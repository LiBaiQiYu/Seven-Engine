import { testExample } from './test-example.mjs';

await testExample(
  'gi-taa-showcase',
  `
 function delta(a,b,min,reason){
   let changes=0;
   for(let i=0;i<a.length;i+=4){
     if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)changes++;
   }
   if(changes<min)throw new Error(reason+' changed only '+changes+' pixels');
 }
 const click=id=>document.getElementById(id).click();
 click('btn-gi-toggle');
 const off=await sample();
 delta(before,off,150,'Disable probes');
 click('btn-gi-toggle');
 const on=await sample();
 delta(off,on,150,'Restore probes');
 if(mode==='default'||mode==='gpu'){
   const az=document.getElementById('range-azimuth');
   az.value='-45';
   az.dispatchEvent(new Event('input'));
   delta(on,await sample(),100,'Sun and probe rebake');
   click('btn-probes-toggle');
   await sample();
   click('btn-probes-toggle');
   click('btn-cam-3');
   const focused=await sample();
   click('btn-dof-toggle');
   await sample();
   click('btn-taa-toggle');
   await sample();
   click('btn-motion-debug');
   delta(focused,await sample(),300,'Camera motion');
   const old=canvas.width;
   canvas.style.width='65vw';
   dispatchEvent(new Event('resize'));
   await sample();
   if(canvas.width>=old)throw new Error('Viewport did not shrink');
 }
`,
  'GI toggle, rebake, TAA, motion and depth of field',
);
