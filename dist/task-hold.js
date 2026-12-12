export const TASK_HOLD_MS=380;
const SLOP=8;
const findTouch=(list,id)=>Array.from(list).find(t=>t.identifier===id);

// Touch Events let us leave scroll native until a stationary hold has claimed the touch.
// Changing touch-action mid-gesture cannot stop a WebView from taking over the pointer.
export function installTaskHold({root=document,source,onHold,onMove,onEnd}){
 let hold=null;
 const stop=(point,moved=false)=>{
  if(!hold)return;
  const finished=hold;
  clearTimeout(finished.timer);
  hold=null;
  if(finished.active)onEnd(point,moved);
 };
 root.addEventListener('touchstart',event=>{
  if(hold||event.touches.length!==1){stop();return;}
  const task=source(event.target),point=event.changedTouches[0];
  if(!task||!point)return;
  const current={id:point.identifier,task,x:point.clientX,y:point.clientY,active:false,moved:false};
  hold=current;
  current.timer=setTimeout(()=>{
   if(hold!==current)return;
   current.active=onHold(task,point)===true;
   if(!current.active)stop();
  },TASK_HOLD_MS);
 },{capture:true,passive:true});
 root.addEventListener('touchmove',event=>{
  if(!hold)return;
  if(event.touches.length!==1){stop();return;}
  const point=findTouch(event.changedTouches,hold.id);
  if(!point)return;
  const distance=Math.hypot(point.clientX-hold.x,point.clientY-hold.y);
  if(!hold.active){if(distance>=SLOP)stop();return;}
  // If scrolling already won, never turn the gesture into a drop.
  if(!event.cancelable){stop();return;}
  event.preventDefault();
  hold.moved||=distance>=SLOP;
  if(hold.moved)onMove(point);
 },{capture:true,passive:false});
 root.addEventListener('touchend',event=>{
  if(!hold)return;
  const point=findTouch(event.changedTouches,hold.id);
  if(!point)return;
  if(hold.active&&event.cancelable)event.preventDefault();
  stop(point,hold.moved);
 },{capture:true,passive:false});
 root.addEventListener('touchcancel',()=>stop(),true);
 root.addEventListener('scroll',()=>{if(hold&&!hold.active)stop();},true);
 root.addEventListener('visibilitychange',()=>stop(),true);
 root.addEventListener('contextmenu',event=>{
  if(!hold?.active)return;
  event.preventDefault();event.stopImmediatePropagation();
 },true);
 return ()=>stop();
}
