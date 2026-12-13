import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {startupScreenHTML} from '../native/startup-screen.js';
import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url),out=new URL('.native-web/',root);
const readSource=async url=>(await readFile(url,'utf8')).replace(/\r\n/g,'\n');
await mkdir(out,{recursive:true});await cp(new URL('dist/',root),out,{recursive:true});
let app=await readSource(new URL('app.js',out));
const replace=(old,value)=>{if(!app.includes(old))throw new Error('Native adapter anchor changed: '+old.slice(0,70));app=app.replace(old,value);};
replace("try {const raw=localStorage.getItem(STORAGE_KEY);state=raw?validateBackup(JSON.parse(raw)):seedState();} catch {state=seedState();loadError=true;}","state=window.nativeSloy.state;");
replace("function saveState() {try {localStorage.setItem(STORAGE_KEY,JSON.stringify(state));return true;} catch {toast('Не удалось сохранить данные в браузере.');return false;}}","function saveState() {return window.nativeSloy.save(state);}");
replace("normalizeState(state);if(materializeRepeats(state,today()))persist({track:false});renderSidebar();","normalizeState(state);renderSidebar();");
replace(' restoreSections();\n restoreMenu?.();'," restoreSections();window.nativeSloy.rendered({page,type,anchor,state});\n restoreMenu?.();");
replace("if(event.key===STORAGE_KEY&&event.newValue)","if(false&&event.key===STORAGE_KEY&&event.newValue)");
replace("\nrender();","\nwindow.nativeSloy.bind({get:()=>state,set:(next,{refresh=true,reset=false,externalIds}={})=>{state=next;undoHistory.rebase(state,{reset,externalIds});if(refresh)render();},record:()=>undoHistory.record(state),navigate:navigatePage,refreshVisibleSleep,toast,canAttachFiles,attachFiles});\nrender();");
app=app.replace('materializeRepeats(state,today());persist();','persist();');
await writeFile(new URL('app.js',out),app);
let model=await readSource(new URL('model.js',out));model=model.replace("timeZone:'Asia/Aqtobe'","timeZone:window.nativeSloy?.settings?.folders?.timezone||'Asia/Aqtobe'");await writeFile(new URL('model.js',out),model);
let wellness=await readSource(new URL('wellness.js',out));wellness=wellness.replace("timeZone:'Asia/Aqtobe'","timeZone:window.nativeSloy?.settings?.folders?.timezone||'Asia/Aqtobe'");await writeFile(new URL('wellness.js',out),wellness);
const sourceHTML=await readSource(new URL('index.html',out));
const appEntry='<script type="module" src="app.js"></script>';
if(!sourceHTML.includes('<body>')||!sourceHTML.includes('</head>')||!sourceHTML.includes(appEntry))throw new Error('Native startup HTML anchors changed');
const html=sourceHTML.replace('<body>','<body data-native-starting>'+startupScreenHTML)
 .replace('</head>','<link rel="stylesheet" href="native.css"></head>')
 .replace(appEntry,'<script type="module" src="platform.js"></script>');
await writeFile(new URL('index.html',out),html);
await cp(new URL('native/native.css',root),new URL('native.css',out));
await build({entryPoints:[fileURLToPath(new URL('native/runtime.js',root))],outfile:fileURLToPath(new URL('platform.js',out)),bundle:true,external:['./app.js'],format:'esm',target:'es2022',minify:true});
console.log('Native frontend prepared. Original dist/ unchanged.');
