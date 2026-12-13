import { testExample } from './test-example.mjs';
await testExample(
  'ssr-showcase',
  `
 function delta(a,b,min,reason){
  let changes=0;
  for(let i=0;i<a.length;i+=4){
   if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)changes++;
  }
  if(changes<min)throw new Error(reason+' changed only '+changes+' pixels');
 }
 const click=id=>document.getElementById(id).click();
 click('btn-view-ssr');
 const reflection=await sample();
 delta(before,reflection,250,'Reflection mode');
 if(mode==='default'||mode==='gpu'){
   // Keep history live across multiple 16-frame jitter cycles.
   let previous=reflection;
   for(let i=0;i<6;i++){
     for(let tick=0;tick<5;tick++)await nextFrame();
     const current=await sample();
     delta(previous,current,5,'Animated reflections');
     previous=current;
   }
   click('btn-view-hiz');
   const depth=await sample();
   delta(reflection,depth,250,'Depth mode');
   click('btn-view-surf');
   const wet=await sample();
   delta(depth,wet,250,'Surface mode');
   const slider=document.getElementById('range-wetness');
   slider.value='0';
   slider.dispatchEvent(new Event('input'));
   delta(wet,await sample(),15,'Wetness');
   click('btn-view-final');
   click('btn-hiz-toggle');
   click('btn-temp-toggle');
   click('btn-cam-cycle');
   for(let i=0;i<8;i++)await nextFrame();
   delta(before,await sample(),200,'Camera preset');
   const oldWidth=canvas.width;
   canvas.style.width='63vw';
   dispatchEvent(new Event('resize'));
   await sample();
   if(canvas.width>=oldWidth)throw new Error('Viewport did not shrink');
   click('btn-ssr-toggle');
   await sample();
   click('btn-view-ssr');
   await sample();
 }
`,
  'Animated SSR with GTAO, Hi-Z, wet surfaces and camera changes',
  'gtao=1&',
);
