//! Desktop-only MCP stdio adapter and authenticated, loopback-only app bridge.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, VecDeque},
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, Shutdown, SocketAddrV4, TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const CLIENTS: [&str; 4] = ["codex", "claude", "opencode", "other"];
const MAX_LINE: u64 = 256 * 1024;
const MAX_LOG: usize = 200;
const MAX_PENDING: usize = 16;
const TIMEOUT: Duration = Duration::from_secs(30);
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

#[derive(Clone, Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    token: String,
}
#[derive(Deserialize)]
struct Hello {
    client: String,
    token: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    at: String,
    client: String,
    action: String,
    result: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub id: u64,
    pub tool: String,
    pub arguments: Value,
}
#[derive(Deserialize, Serialize)]
struct Reply {
    ok: bool,
    value: Value,
}
impl Reply {
    fn success(value: Value) -> Self {
        Self { ok: true, value }
    }
    fn fail(message: &str) -> Self {
        Self {
            ok: false,
            value: json!(message),
        }
    }
}
struct Pending {
    work: Work,
    expires: Instant,
    sender: mpsc::SyncSender<Reply>,
}
#[derive(Default)]
struct State {
    token: Option<String>,
    allow_create: bool,
    allow_create_structure: bool,
    next: u64,
    active: BTreeMap<String, usize>,
    sockets: BTreeMap<u64, TcpStream>,
    queue: VecDeque<Pending>,
    issued: BTreeMap<u64, mpsc::SyncSender<Reply>>,
    events: VecDeque<Event>,
}
impl State {
    fn clear_sessions(&mut self) {
        for (_, socket) in std::mem::take(&mut self.sockets) {
            let _ = socket.shutdown(Shutdown::Both);
        }
        self.active.clear();
        self.queue.clear();
        self.issued.clear();
    }
}
struct Inner {
    endpoint: PathBuf,
    log: PathBuf,
    port: u16,
    sessions: AtomicUsize,
    state: Mutex<State>,
}
pub struct Bridge(Arc<Inner>);

fn write_private(path: &Path, body: &[u8]) -> io::Result<()> {
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // Use a new file, never truncate a symlink left in the user data directory.
    let mut file = options.open(&temp)?;
    let result = file.write_all(body);
    drop(file);
    if let Err(err) = result.and_then(|()| fs::rename(&temp, path)) {
        let _ = fs::remove_file(&temp);
        return Err(err);
    }
    Ok(())
}

impl Bridge {
    pub fn start(data: &Path) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let port = listener.local_addr()?.port();
        let log = data.join("mcp-audit.json");
        let prior: VecDeque<Event> = fs::read(&log)
            .ok()
            .filter(|bytes| bytes.len() < MAX_LINE as usize)
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let inner = Arc::new(Inner {
            endpoint: data.join("mcp-endpoint.json"),
            log,
            port,
            sessions: AtomicUsize::new(0),
            state: Mutex::new(State {
                events: prior,
                ..State::default()
            }),
        });
        let weak = Arc::downgrade(&inner);
        listener.set_nonblocking(true)?;
        thread::Builder::new()
            .name("sloy-mcp-bridge".into())
            .spawn(move || {
                while let Some(inner) = weak.upgrade() {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            if inner
                                .sessions
                                .fetch_update(Ordering::AcqRel, Ordering::Relaxed, |count| {
                                    (count < 12).then_some(count + 1)
                                })
                                .is_err()
                            {
                                continue;
                            }
                            let worker = inner.clone();
                            if thread::Builder::new()
                                .name("sloy-mcp-client".into())
                                .spawn(move || {
                                    let _slot = SessionSlot(worker.clone());
                                    let _ = connection(worker, stream);
                                })
                                .is_err()
                            {
                                inner.sessions.fetch_sub(1, Ordering::AcqRel);
                            }
                        }
                        Err(err) if err.kind() == io::ErrorKind::WouldBlock => {
                            drop(inner);
                            thread::sleep(Duration::from_millis(40));
                        }
                        Err(_) => break,
                    }
                }
            })?;
        Ok(Self(inner))
    }

    pub fn configure(
        &self,
        enabled: bool,
        allow_create: bool,
        allow_create_structure: bool,
        token: &str,
    ) -> Result<(), String> {
        let mut state = self.0.state.lock().map_err(|e| e.to_string())?;
        if !enabled {
            if state.token.take().is_some() {
                let _ = fs::remove_file(&self.0.endpoint);
            }
            state.allow_create = false;
            state.allow_create_structure = false;
            state.clear_sessions();
            return Ok(());
        }
        if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("Invalid MCP session token".into());
        }
        if state.token.as_deref() != Some(token) {
            let endpoint = Endpoint {
                port: self.0.port,
                token: token.into(),
            };
            let bytes = serde_json::to_vec(&endpoint).map_err(|e| e.to_string())?;
            write_private(&self.0.endpoint, &bytes).map_err(|e| e.to_string())?;
            state.token = Some(token.into());
            state.clear_sessions();
        }
        state.allow_create = allow_create;
        state.allow_create_structure = allow_create_structure;
        Ok(())
    }
    pub fn endpoint_path(&self) -> &Path {
        &self.0.endpoint
    }
    pub fn status(&self) -> Value {
        let Ok(state) = self.0.state.lock() else {
            return json!({});
        };
        json!({"active": state.active, "events": state.events, "enabled": state.token.is_some()})
    }
    pub fn next(&self) -> Option<Work> {
        let mut state = self.0.state.lock().ok()?;
        while let Some(item) = state.queue.pop_front() {
            if item.expires <= Instant::now() {
                let _ = item
                    .sender
                    .try_send(Reply::fail("Sloy did not start the operation in time."));
                continue;
            }
            if let Some(message) = write_denial(&state, &item.work.tool) {
                let _ = item.sender.try_send(Reply::fail(message));
                continue;
            }
            if state.issued.len() >= MAX_PENDING {
                let _ = item.sender.try_send(Reply::fail("Sloy is busy."));
                continue;
            }
            state.issued.insert(item.work.id, item.sender);
            return Some(item.work);
        }
        None
    }
    pub fn finish(&self, id: u64, ok: bool, value: Value) {
        if let Ok(mut state) = self.0.state.lock() {
            if let Some(sender) = state.issued.remove(&id) {
                let _ = sender.try_send(Reply { ok, value });
            }
        }
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.configure(false, false, false, "");
    }
}
struct SessionSlot(Arc<Inner>);
impl Drop for SessionSlot {
    fn drop(&mut self) {
        self.0.sessions.fetch_sub(1, Ordering::AcqRel);
    }
}
struct Session {
    id: u64,
    inner: Arc<Inner>,
    client: String,
    token: String,
    clean_shutdown: bool,
}
impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(mut state) = self.inner.state.lock() {
            state.sockets.remove(&self.id);
            if state.token.as_deref() == Some(self.token.as_str()) {
                if let Some(count) = state.active.get_mut(&self.client) {
                    *count = count.saturating_sub(1);
                }
                self.inner.record(
                    &mut state,
                    &self.client,
                    "disconnect",
                    if self.clean_shutdown { "ok" } else { "error" },
                );
            }
        }
    }
}
impl Inner {
    fn record(&self, state: &mut State, client: &str, action: &str, result: &str) {
        state.events.push_front(Event {
            at: chrono::Utc::now().to_rfc3339(),
            client: client.into(),
            action: action.into(),
            result: result.into(),
        });
        state.events.truncate(MAX_LOG);
        if let Ok(bytes) = serde_json::to_vec(&state.events) {
            let _ = write_private(&self.log, &bytes);
        }
    }
}
fn read_line(reader: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let mut bytes = Vec::new();
    let count = reader.take(MAX_LINE + 1).read_until(b'\n', &mut bytes)?;
    if count == 0 {
        return Ok(None);
    }
    if count as u64 > MAX_LINE {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "MCP message is too large",
        ));
    }
    Ok(Some(bytes))
}
fn send_line(writer: &mut impl Write, value: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, value)?;
    writer.write_all(b"\n")?;
    writer.flush()
}
fn write_denial(state: &State, tool: &str) -> Option<&'static str> {
    match tool {
        "create_idea" | "create_task" if !state.allow_create => {
            Some("Creation permission is disabled in Sloy.")
        }
        "create_project" | "create_area" if !state.allow_create_structure => {
            Some("Project and area creation permission is disabled in Sloy.")
        }
        _ => None,
    }
}
fn action_for(tool: &str) -> Option<&'static str> {
    match tool {
        "list_ideas" => Some("read"),
        "search_sloy" => Some("search"),
        "create_idea" => Some("create_idea"),
        "create_task" => Some("create_task"),
        "create_project" => Some("create_project"),
        "create_area" => Some("create_area"),
        _ => None,
    }
}
fn connection(inner: Arc<Inner>, stream: TcpStream) -> io::Result<()> {
    // Winsock can inherit the listener's nonblocking mode on accept.
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    let mut reader = BufReader::new(stream);
    let Some(bytes) = read_line(&mut reader)? else {
        return Ok(());
    };
    let hello: Hello = serde_json::from_slice(&bytes)?;
    // A client name labels this configured channel, not the identity of a binary.
    let session_id = {
        let mut state = inner
            .state
            .lock()
            .map_err(|err| io::Error::other(err.to_string()))?;
        if !CLIENTS.contains(&hello.client.as_str())
            || state.token.as_deref() != Some(hello.token.as_str())
        {
            return send_line(
                reader.get_mut(),
                &Reply::fail("MCP is disabled or the session has changed."),
            );
        }
        let control = reader.get_ref().try_clone()?;
        state.next += 1;
        let id = state.next;
        state.sockets.insert(id, control);
        *state.active.entry(hello.client.clone()).or_default() += 1;
        inner.record(&mut state, &hello.client, "connect", "ok");
        id
    };
    let mut session = Session {
        id: session_id,
        inner,
        client: hello.client,
        token: hello.token,
        clean_shutdown: false,
    };
    // Clear the handshake timeout on the same socket used to read requests.
    reader.get_ref().set_read_timeout(None)?;
    send_line(reader.get_mut(), &Reply::success(Value::Null))?;
    while let Some(bytes) = read_line(&mut reader)? {
        let request: Value = serde_json::from_slice(&bytes)?;
        let tool = request["tool"].as_str().unwrap_or("");
        let Some(action) = action_for(tool) else {
            send_line(reader.get_mut(), &Reply::fail("Unknown Sloy tool."))?;
            continue;
        };
        let mut denied = false;
        let response = {
            let mut state = session
                .inner
                .state
                .lock()
                .map_err(|err| io::Error::other(err.to_string()))?;
            if state.token.as_deref() != Some(session.token.as_str()) {
                return send_line(
                    reader.get_mut(),
                    &Reply::fail("The Sloy MCP session has ended."),
                );
            }
            if let Some(message) = write_denial(&state, tool) {
                denied = true;
                Err(Reply::fail(message))
            } else if state.queue.len() >= MAX_PENDING {
                Err(Reply::fail("Sloy is busy."))
            } else {
                let (sender, receiver) = mpsc::sync_channel(1);
                state.next += 1;
                let id = state.next;
                state.queue.push_back(Pending {
                    work: Work {
                        id,
                        tool: tool.into(),
                        arguments: request["arguments"].clone(),
                    },
                    expires: Instant::now() + TIMEOUT,
                    sender,
                });
                Ok((id, receiver))
            }
        };
        let reply = match response {
            Ok((id, receiver)) => match receiver.recv_timeout(TIMEOUT) {
                Ok(reply) => reply,
                Err(_) => {
                    if let Ok(mut state) = session.inner.state.lock() {
                        state.issued.remove(&id);
                        state.queue.retain(|item| item.work.id != id);
                    }
                    Reply::fail("No response from Sloy. Inspect the vault before retrying a write.")
                }
            },
            Err(reply) => reply,
        };
        if let Ok(mut state) = session.inner.state.lock() {
            session.inner.record(
                &mut state,
                &session.client,
                action,
                if denied {
                    "denied"
                } else if reply.ok {
                    "ok"
                } else {
                    "error"
                },
            );
        }
        send_line(reader.get_mut(), &reply)?;
    }
    session.clean_shutdown = true;
    Ok(())
}
fn tool_manifest() -> Value {
    let title = json!({"type":"string","minLength":1,"maxLength":100});
    let description = json!({"type":"string","maxLength":3000});
    let project = json!({"type":"string","minLength":1,"maxLength":500,"description":"Exact project ID from search_sloy or create_project."});
    let area = json!({"type":"string","minLength":1,"maxLength":500,"description":"Exact area ID from search_sloy or create_area."});
    let parent = json!({"type":"string","minLength":1,"maxLength":500,"description":"Exact parent task ID from search_sloy or create_task."});
    let due = json!({"type":"string","format":"date","pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$","description":"Local due date YYYY-MM-DD. Required for recurrence. For Mondays set this to the first Monday."});
    json!([
        {"name":"list_ideas","description":"List ideas from the active Sloy vault.",
         "inputSchema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":50}},"additionalProperties":false}},
        {"name":"search_sloy","description":"Search ideas, tasks, projects or areas in the active Sloy vault.",
         "inputSchema":{"type":"object","properties":{"query":{"type":"string","maxLength":200},"kind":{"enum":["ideas","tasks","projects","areas"]},"limit":{"type":"integer","minimum":1,"maximum":50}},"required":["query"],"additionalProperties":false}},
        {"name":"create_idea","description":"Create an idea if idea and task creation is allowed.",
         "inputSchema":{"type":"object","properties":{"title":title,"description":description,"projectId":project},"required":["title"],"additionalProperties":false}},
        {"name":"create_task","description":"Create a task or subtask if idea and task creation is allowed. Omit the destination for Inbox; otherwise supply exactly one of projectId, areaId, parentTaskId.",
         "inputSchema":{"type":"object","properties":{"title":title,"description":description,"projectId":project,"areaId":area,"parentTaskId":parent,"due":due,"recurrence":{"type":"string","enum":["none","weekly","weekdays"],"description":"weekly repeats on the weekday of the first due date; weekdays means Monday through Friday."}},"required":["title"],"additionalProperties":false}},
        {"name":"create_area","description":"Create an area (zone) if project and area creation is allowed.",
         "inputSchema":{"type":"object","properties":{"title":title,"description":description},"required":["title"],"additionalProperties":false}},
        {"name":"create_project","description":"Create a project if project and area creation is allowed. Supply at most one destination: an areaId or a parentProjectId (top-level project).",
         "inputSchema":{"type":"object","properties":{"title":title,"description":description,"areaId":area,"parentProjectId":project},"required":["title"],"additionalProperties":false}}
    ])
}
fn rpc(id: Value, result: Result<Value, (i32, &str)>) -> Value {
    match result {
        Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
        Err((code, message)) => {
            json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
        }
    }
}
fn tool_result(reply: Reply) -> Value {
    let text = if reply.ok {
        reply.value.to_string()
    } else {
        reply
            .value
            .as_str()
            .unwrap_or("Sloy could not complete the request.")
            .to_owned()
    };
    json!({"content":[{"type":"text","text":text}],"isError":!reply.ok})
}
fn open_bridge(endpoint: &Path, client: &str) -> io::Result<(TcpStream, BufReader<TcpStream>)> {
    let bytes = fs::read(endpoint)?;
    if bytes.len() >= 4096 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid local Sloy endpoint",
        ));
    }
    let endpoint: Endpoint = serde_json::from_slice(&bytes)?;
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, endpoint.port);
    let mut stream = TcpStream::connect_timeout(&address.into(), Duration::from_secs(3))?;
    stream.set_read_timeout(Some(TIMEOUT + Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    send_line(
        &mut stream,
        &json!({"client":client,"token":endpoint.token}),
    )?;
    if !read_reply(&mut reader)?.ok {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "MCP is disabled in Sloy",
        ));
    }
    Ok((stream, reader))
}
fn read_reply(reader: &mut impl BufRead) -> io::Result<Reply> {
    let bytes = read_line(reader)?.ok_or_else(|| io::Error::from(io::ErrorKind::UnexpectedEof))?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn serve(
    mut input: impl BufRead,
    mut output: impl Write,
    endpoint: &Path,
    client: &str,
) -> io::Result<()> {
    // A lost app socket does not invalidate the client's stdio handshake.
    let mut initialized = false;
    let mut bridge = None;
    while let Some(bytes) = read_line(&mut input)? {
        let Ok(request) = serde_json::from_slice::<Value>(&bytes) else {
            send_line(
                &mut output,
                &rpc(Value::Null, Err((-32700, "Invalid JSON"))),
            )?;
            continue;
        };
        let Some(method) = request["method"]
            .as_str()
            .filter(|_| request["jsonrpc"] == "2.0")
        else {
            send_line(
                &mut output,
                &rpc(request["id"].clone(), Err((-32600, "Invalid request"))),
            )?;
            continue;
        };
        let Some(id) = request.get("id").cloned() else {
            continue;
        }; // notifications
        let params = &request["params"];
        let answer = match method {
            "initialize" => match open_bridge(endpoint, client) {
                Ok(connection) => {
                    initialized = true;
                    bridge = Some(connection);
                    let asked = params["protocolVersion"].as_str().unwrap_or("");
                    let protocol = if VERSIONS.contains(&asked) {
                        asked
                    } else {
                        VERSIONS[0]
                    };
                    Ok(
                        json!({"protocolVersion":protocol,"capabilities":{"tools":{}},"serverInfo":{"name":"sloy","version":env!("CARGO_PKG_VERSION")}}),
                    )
                }
                Err(_) => Err((
                    -32002,
                    "Open the desktop Sloy app and enable MCP in its settings.",
                )),
            },
            "ping" => Ok(json!({})),
            "server/discover" => Err((-32601, "Method not found")),
            _ if !initialized => Err((-32002, "The MCP connection is not initialized.")),
            "tools/list" => Ok(json!({"tools":tool_manifest()})),
            "tools/call" => {
                let tool = params["name"].as_str().unwrap_or("");
                if action_for(tool).is_none() {
                    Err((-32602, "Unknown Sloy tool"))
                } else {
                    let request = json!({"tool": tool, "arguments": params["arguments"]});
                    let read_only = matches!(tool, "list_ideas" | "search_sloy");
                    let mut retries_left = usize::from(read_only);
                    let reply = loop {
                        if bridge.is_none() {
                            match open_bridge(endpoint, client) {
                                Ok(connection) => bridge = Some(connection),
                                Err(_) => break Reply::fail("Sloy is not reachable. Open the desktop app and enable MCP in its settings."),
                            }
                        }
                        let response = bridge.as_mut().and_then(|(stream, reader)| {
                            send_line(stream, &request).ok()?;
                            read_reply(reader).ok()
                        });
                        if let Some(reply) = response {
                            break reply;
                        }
                        bridge = None;
                        if retries_left == 0 {
                            break Reply::fail(if read_only {
                                "Lost the connection to Sloy. Try the read again when Sloy is open."
                            } else {
                                "Lost the connection to Sloy before confirming the write. Inspect the vault before retrying."
                            });
                        }
                        retries_left -= 1;
                    };
                    Ok(tool_result(reply))
                }
            }
            _ => Err((-32601, "Method not found")),
        };
        send_line(&mut output, &rpc(id, answer))?;
    }
    Ok(())
}

pub fn run_stdio(args: &[String]) -> io::Result<()> {
    let [endpoint, client] = args else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Usage: sloy --mcp <endpoint-file> <client>",
        ));
    };
    if !CLIENTS.contains(&client.as_str()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Unknown MCP client label",
        ));
    }
    serve(
        io::stdin().lock(),
        io::stdout().lock(),
        Path::new(endpoint),
        client,
    )
}
