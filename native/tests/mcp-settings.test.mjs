import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatMcpConfig,isDesktopMcp,mcpPanelHTML,readMcpPrefs,saveMcpPrefs,scrollMcpLogWithShift,selectMcpEvents} from '../mcp-settings.js';

test('MCP settings are desktop-only, independent of window width',()=>{
 assert.equal(isDesktopMcp({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}),true);
 assert.equal(isDesktopMcp({userAgent:'Mozilla/5.0 (X11; Linux x86_64)'}),true);
 assert.equal(isDesktopMcp({userAgent:'Mozilla/5.0 (Linux; Android 15) Mobile'}),false);
 assert.equal(isDesktopMcp({userAgent:'Mozilla/5.0 (iPhone)'}),false);
 assert.equal(isDesktopMcp({platform:'MacIntel',maxTouchPoints:5}),false);
});
test('creation is opt-in and settings from one vault cannot enable another',()=>{
 const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
 const off={enabled:false,allowCreate:false,allowCreateStructure:false};
 assert.deepEqual(readMcpPrefs(storage,'vault-A'),off);
 saveMcpPrefs(storage,'vault-A',{enabled:true,allowCreate:true});
 assert.deepEqual(readMcpPrefs(storage,'vault-A'),{enabled:true,allowCreate:true,allowCreateStructure:false});
 saveMcpPrefs(storage,'vault-A',{enabled:true,allowCreate:false,allowCreateStructure:true});
 assert.deepEqual(readMcpPrefs(storage,'vault-A'),{enabled:true,allowCreate:false,allowCreateStructure:true});
 assert.deepEqual(readMcpPrefs(storage,'vault-B'),off);
 assert.throws(()=>saveMcpPrefs(storage,'',{enabled:true,allowCreate:true}),/хранилище/);
});
test('MCP surface has three client controls, no reading toggle and no fabricated active status',()=>{
 const html=mcpPanelHTML();
 for(const name of ['Claude Desktop','Codex','OpenCode'])assert.ok(html.includes('aria-label="Подключить '+name+'"'));
 assert.equal(html.match(/data-mcp-pref=/g).length,3);
 assert.match(html,/Разрешить создание идей и задач/);
 assert.doesNotMatch(html,/Чтение и поиск|>Активен</);
 assert.match(html,/Только ошибки/);
});
test('journal viewport is focusable and Shift-wheel scrolls vertically for both wheel axes',()=>{
 assert.match(mcpPanelHTML(),/<div class="mcp-log-viewport"[^>]+role="region"[^>]+tabindex="0">/);
 const viewport={scrollHeight:1000,clientHeight:320,scrollTop:100};
 let handled=0;
 const wheel=(options)=>scrollMcpLogWithShift({shiftKey:true,deltaMode:0,deltaX:0,deltaY:0,
  preventDefault:()=>handled++,...options},viewport);
 wheel({deltaX:2,deltaMode:1});
 wheel({deltaY:-20});
 assert.equal(viewport.scrollTop,112);
 wheel({shiftKey:false,deltaY:40});
 wheel({ctrlKey:true,deltaY:40});
 viewport.scrollHeight=320;
 wheel({deltaY:40});
 assert.equal(viewport.scrollTop,112);
 assert.equal(handled,2);
});
test('journal filters by client and result without reading note content',()=>{
 const events=[
  {client:'codex',action:'create_idea',result:'ok',at:'2026-12-03T12:00:00Z'},
  {client:'claude',action:'connect',result:'error',at:'2026-12-03T12:01:00Z'},
  {client:'codex',action:'create_task',result:'denied',at:'2026-12-03T12:02:00Z'},
  {client:'third-party',action:'read',result:'ok',at:'2026-12-03T12:03:00Z'}
 ];
 assert.deepEqual(selectMcpEvents(events,{client:'codex',errorsOnly:true}),[events[2]]);
 assert.deepEqual(selectMcpEvents(events),[events[2],events[1],events[0]]);
});

test('client configurations use the same desktop executable without a network address',()=>{
 const args=['--mcp','C:\\Users\\QA\\mcp-endpoint.json','codex'],command='C:\\Program Files\\Sloy\\sloy.exe';
 const codex=formatMcpConfig('codex',{command,args});
 assert.match(codex,/\[mcp_servers\.sloy\]/);
 assert.equal(JSON.parse(codex.split('\n')[1].split(' = ')[1]),command);
 assert.deepEqual(JSON.parse(formatMcpConfig('claude',{command,args})).mcpServers.sloy,{command,args});
 assert.deepEqual(JSON.parse(formatMcpConfig('opencode',{command,args})).mcp.sloy.command,[command,...args]);
});

test('manual MCP discloses a portable command and separate arguments without opening an auto-connection dialog',()=>{
 const html=mcpPanelHTML();
 assert.match(html,/Другие агенты/);
 assert.match(html,/>stdio</);
 assert.match(html,/Копировать JSON/);
 assert.doesNotMatch(html,/<dialog|Подтвердить подключение/);
 const command='/opt/Sloy App/sloy',args=['--mcp','/tmp/sloy profile/mcp-endpoint.json','other'];
 assert.deepEqual(JSON.parse(formatMcpConfig('other',{command,args})),{command,args});
 assert.equal(selectMcpEvents([{at:'2026-12-03T10:00:00Z',client:'other',action:'read',result:'ok'}]).length,1);
});
