const allowsWheel=overflow=>overflow==='auto'||overflow==='scroll'||overflow==='overlay';
const blocksScrollChain=overscroll=>overscroll==='contain'||overscroll==='none';

export function initNestedScroll(doc=document){
 const view=doc.defaultView;
 doc.addEventListener('wheel',event=>{
  const {cancelable,defaultPrevented,ctrlKey,metaKey,shiftKey,deltaMode,deltaX,deltaY}=event;
  if(!cancelable||defaultPrevented||ctrlKey||metaKey||!(deltaX||deltaY))return;

  let inner,outer;
  for(const element of event.composedPath()){
   if(element.nodeType!==1)continue;
   const style=view.getComputedStyle(element);
   const viewport=element===doc.scrollingElement;
   const overflow=axis=>{
    const value=style[axis];
    if(!viewport||value!=='visible')return value;
    const bodyOverflow=doc.body&&view.getComputedStyle(doc.body)[axis];
    return bodyOverflow==='hidden'||bodyOverflow==='clip'?bodyOverflow:'auto';
   };
   const canScrollY=allowsWheel(overflow('overflowY')),canScrollX=allowsWheel(overflow('overflowX'));
   const vertical=canScrollY&&element.scrollHeight>element.clientHeight;
   const horizontal=canScrollX&&element.scrollWidth>element.clientWidth;
   // Even an empty overflow container with overscroll containment can trap the wheel.
   const containsWheel=(canScrollY&&blocksScrollChain(style.overscrollBehaviorY))||
    (canScrollX&&blocksScrollChain(style.overscrollBehaviorX));
   if(!inner&&(vertical||horizontal||containsWheel))inner={element,vertical,horizontal};
   else if(inner&&(vertical||horizontal))outer={element,vertical,horizontal};
   // A fixed panel or a modal has its own scroll chain, separate from the page.
   if(style.position==='fixed'||element.matches(':modal'))break;
  }
  if(!outer)return;

  const {element,vertical,horizontal}=shiftKey?inner:outer;
  // Some browsers report Shift+wheel on the horizontal axis even over vertical lists.
  const x=horizontal?(deltaX||(shiftKey&&!vertical?deltaY:0)):0;
  const y=vertical?(deltaY||(shiftKey&&!horizontal?deltaX:0)):0;
  event.preventDefault();
  if(!(x||y))return;
  const lineHeight=deltaMode===1?parseFloat(view.getComputedStyle(element).lineHeight)||16:1;
  element.scrollBy({
   left:x*(deltaMode===2?element.clientWidth:lineHeight),
   top:y*(deltaMode===2?element.clientHeight:lineHeight),
   behavior:'instant'
  });
 },{passive:false});
}
