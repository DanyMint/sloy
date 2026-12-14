import {readdir,lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function observeFixture(dir,planFiles){
 const paths=new Set(planFiles.map(file=>file.path)),parents=new Set();
 for(const path of paths){
  const parts=path.split('/');
  for(let depth=1;depth<parts.length;depth++)parents.add(parts.slice(0,depth).join('/'));
 }
 const files=[],metadata=[];
 async function walk(relative){
  for(const leaf of (await readdir(join(dir,relative))).sort()){
   const path=relative?relative+'/'+leaf:leaf,absolute=join(dir,...path.split('/'));
   const stat=await lstat(absolute,{bigint:true});
   if(stat.isDirectory()&&parents.has(path)){await walk(path);continue;}
   const bytes=paths.has(path)&&stat.isFile()&&stat.nlink===1n?await readFile(absolute):null;
   files.push({path,bytes});
   metadata.push({path,mtime:stat.mtimeNs,size:stat.size,inode:stat.ino,sha256:bytes?hash(bytes):null});
  }
 }
 await walk('');
 return {files,metadata};
}
