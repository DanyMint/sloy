import {open} from 'node:fs/promises';
import {Buffer} from 'node:buffer';
import {maxBackupBytes,preflightBrowserImport} from '../native/browser-import-audit.js';

async function readExport(path){
 const source=await open(path,'r');
 try{
  const before=await source.stat();
  if(!before.isFile()||before.size>maxBackupBytes)throw new Error('invalid-export-file');
  const bytes=Buffer.alloc(before.size+1);
  const {bytesRead}=await source.read(bytes,0,bytes.length,0);
  const after=await source.stat();
  if(bytesRead!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)
   throw new Error('source-changed-during-read');
  return bytes.subarray(0,bytesRead);
 }finally{await source.close();}
}

try{
 const [path,flag,expected,...extra]=process.argv.slice(2);
 if(!path||extra.length||flag&&(flag!=='--sha256'||!/^[a-fA-F0-9]{64}$/.test(expected??'')))
  throw new Error('Usage: node scripts/browser-import-audit.mjs EXPORT.json [--sha256 HEX]');
 const report=preflightBrowserImport(await readExport(path));
 const sourceHash=expected?report.sha256===expected.toLowerCase()?'matches':'mismatch':'not-compared';
 if(sourceHash==='mismatch'){
  report.status='blocked';
  report.files=[];
  report.blockers.push({path:'',status:'source-sha256-mismatch'});
 }
 console.log(JSON.stringify({...report,sourceHash},null,2));
 if(report.status==='blocked')process.exitCode=1;
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
