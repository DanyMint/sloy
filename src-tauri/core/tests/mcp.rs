#![cfg(not(any(target_os = "android", target_os = "ios")))]
use serde_json::{json, Value};
use sloy_core::mcp::{serve, Bridge};
use std::{
    io::{BufRead, BufReader, Write},
    net::{Ipv4Addr, TcpStream},
    thread,
    time::Duration,
};
use tempfile::tempdir;

#[test]
fn tool_calls_bridge_to_app_and_creation_requires_permission() {
    let dir = tempdir().unwrap();
    let bridge = Bridge::start(dir.path()).unwrap();
    let token = "a".repeat(64);
    bridge.configure(true, false, &token).unwrap();
    let read_json = |file: &std::path::Path| -> Value {
        serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
    };
    let endpoint = read_json(bridge.endpoint_path());
    let mut stream = TcpStream::connect((
        Ipv4Addr::LOCALHOST,
        endpoint["port"].as_u64().unwrap() as u16,
    ))
    .unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let line = |reader: &mut BufReader<TcpStream>| -> Value {
        let mut s = String::new();
        reader.read_line(&mut s).unwrap();
        serde_json::from_str(&s).unwrap()
    };
    writeln!(stream, "{}", json!({"client":"codex","token":token})).unwrap();
    assert_eq!(line(&mut reader)["ok"], true);
    assert_eq!(bridge.status()["active"]["codex"], 1);
    writeln!(
        stream,
        "{}",
        json!({"tool":"create_idea","arguments":{"title":"Never queued"}})
    )
    .unwrap();
    assert_eq!(line(&mut reader)["ok"], false);
    assert!(bridge.next().is_none());
    assert_eq!(bridge.status()["events"][0]["result"], "denied");

    bridge.configure(true, true, &token).unwrap();
    writeln!(
        stream,
        "{}",
        json!({"tool":"create_idea","arguments":{"title":"QA"}})
    )
    .unwrap();
    let task = (0..100)
        .find_map(|_| {
            thread::sleep(Duration::from_millis(5));
            bridge.next()
        })
        .unwrap();
    assert_eq!(task.arguments["title"], "QA");
    bridge.finish(task.id, true, json!({"id":"idea-test"}));
    assert_eq!(line(&mut reader)["value"]["id"], "idea-test");
    assert_eq!(bridge.status()["events"][0]["result"], "ok");
    assert!(!std::fs::read_to_string(dir.path().join("mcp-audit.json"))
        .unwrap()
        .contains("idea-test"));

    let input = br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
"#;
    let mut output = Vec::new();
    serve(&input[..], &mut output, bridge.endpoint_path(), "opencode").unwrap();
    let messages: Vec<Value> = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|item| serde_json::from_str(item).unwrap())
        .collect();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0]["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(messages[1]["result"]["tools"].as_array().unwrap().len(), 4);
    bridge.configure(false, false, "").unwrap();
    assert!(!bridge.endpoint_path().exists());
}

#[test]
fn a_bridge_rejects_unknown_and_unauthenticated_peers() {
    let dir = tempdir().unwrap();
    let bridge = Bridge::start(dir.path()).unwrap();
    bridge.configure(true, true, &"b".repeat(64)).unwrap();
    let endpoint: Value =
        serde_json::from_slice(&std::fs::read(bridge.endpoint_path()).unwrap()).unwrap();
    let mut stream = TcpStream::connect((
        Ipv4Addr::LOCALHOST,
        endpoint["port"].as_u64().unwrap() as u16,
    ))
    .unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    writeln!(stream, "{}", json!({"client":"claude","token":"wrong"})).unwrap();
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["ok"], false);
    assert_eq!(bridge.status()["active"], json!({}));
}
