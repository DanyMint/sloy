import test from 'node:test';
import assert from 'node:assert/strict';
import {startupScreen,startupScreenHTML} from '../startup-screen.js';

function fixture(){
 const status={},progress={},retry={hidden:true,addEventListener(_,callback){this.click=callback;},focus(){this.focused=true;}};
 const screen={querySelector:selector=>({'[data-startup-status]':status,'.startup-progress':progress,'[data-startup-retry]':retry}[selector]),remove(){this.removed=true;}};
 const body={removeAttribute(name){this.removed=name;}};
 let reloads=0;
 const startup=startupScreen({getElementById:()=>screen,body},()=>reloads++);
 return {startup,status,progress,retry,screen,body,reloads:()=>reloads};
}

test('startup is present in initial HTML with an accessible status and no fake percentage',()=>{
 assert.match(startupScreenHTML,/id="native-startup"/u);
 assert.match(startupScreenHTML,/role="status"[^>]*>Загружаем настройки…/u);
 assert.match(startupScreenHTML,/assets\/sloy-logo\.png/u);
 assert.doesNotMatch(startupScreenHTML,/%/u);
});

test('startup changes stage, yields to setup and disappears as soon as the view mounts',()=>{
 const {startup,status,screen,body}=fixture();
 startup.stage('sync');
 assert.equal(status.textContent,'Сверяем изменения…');
 startup.stage('scan');
 assert.equal(status.textContent,'Читаем хранилище…');
 startup.show(false);
 assert.equal(screen.hidden,true);
 startup.finish();
 assert.equal(screen.removed,true);
 assert.equal(body.removed,'data-native-starting');
 startup.stage('sync');
 assert.equal(status.textContent,'Читаем хранилище…');
});

test('a startup failure replaces the indicator with a focused retry action',()=>{
 const {startup,status,retry,progress,screen,reloads}=fixture();
 startup.show(false);
 startup.fail();
 assert.equal(screen.hidden,false);
 assert.equal(status.textContent,'Не удалось запустить Sloy.');
 assert.equal(progress.hidden,true);
 assert.equal(retry.hidden,false);
 assert.equal(retry.focused,true);
 retry.click();
 assert.equal(reloads(),1);
});
