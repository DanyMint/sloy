import {createSyntheticBrowserWriter} from './synthetic-browser-writer.mjs';
import {observeFixture} from './browser-observer.mjs';

process.once('message',async ({root,source,id,mode})=>{
 let links=0;
 try{
  const writer=await createSyntheticBrowserWriter(null,observeFixture,root);
  const result=await writer.apply(source,id,{beforeLink:async()=>{
   if(mode==='pause'&&++links===2){
    process.send('before-second-link');
    await new Promise(resolve=>process.once('disconnect',resolve));
   }
  }});
  process.send(result);
 }catch(error){
  process.send({error:error.message});
 }
 process.disconnect();
});
