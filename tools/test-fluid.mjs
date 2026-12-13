import { testExample } from './test-example.mjs';
await testExample(
  'fluid-ocean',
  `
 document.querySelector('#btn-splash').click();
 document.querySelector('#btn-cam-under').click();
 while(!document.querySelector('#stat-depth').textContent.includes('水下'))await nextFrame();
 const after=await sample();
 let changes=0;
 for(let i=0;i<after.length;i+=4)if(Math.abs(before[i+1]-after[i+1])>8)changes++;
 if(changes<100)throw new Error('Underwater camera did not change scene');
`,
  'Surface and underwater',
);
