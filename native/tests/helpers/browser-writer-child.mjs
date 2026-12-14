import {createSyntheticBrowserWriter} from './synthetic-browser-writer.mjs';
import {observeFixture} from './browser-observer.mjs';

process.once('message',async ({root,source,id,mode})=>{
 const pause=async boundary=>{
  if(mode!==boundary)return;
  process.send(boundary);
  await new Promise(resolve=>process.once('disconnect',resolve));
 };
 try{
  const writer=await createSyntheticBrowserWriter(null,observeFixture,root);
  const result=await writer.apply(source,id,{
   afterIntent:()=>pause('intent'),
   afterPublish:count=>count===1?pause('publication'):undefined,
   afterReceipt:()=>pause('receipt'),
  });
  process.send(result);
 }catch(error){
  process.send({error:error.message});
 }
 process.disconnect();
});
