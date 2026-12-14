import { URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';
const runner = `
async function run(){
  let worst=0,previous,priorGl,priorGpu,worstFraction=0,worstStep='',steps=0;
  const shadowMasks=new Map();
  const grassSteps=['grass','grassTime','grassPulse','grassStep','grassWind','grassStep','grassWind','grassPulse','grassShadow','grassShadow','grassCsm','grassShadow','grassShadow','grassCloud','grassDrift','grassDrift','grassGi','grassMask','grassSss','grassSurface','odd','grassTime','wide','grassSurface','grass'];
  const treeSteps=[
    'trees','treeCloud','treeDrift','treeDrift','treeCloud','treeShadow','treeWind','treeWind','treeTime','treeTime',
    'treeStill','treeTime','treeTime','treeStill','treeShadow',
    'treeTime','treeShadow','treeShadow','treePulse','treePair','treePulse','treePair',
    'treeCsm','treeWind','treeWind','treeShadow','treeShadow','odd','treeTime','wide','treeCsm','trees'
  ];
  // Switch off the caster at two poses with an unchanged camera to isolate the shadow.
  const clothSteps=[
    'cloth','clothShadow','clothWind','clothWind','clothShadow',
    'clothLater','clothShadow','clothShadow','clothCsm','clothWind','clothWind',
    'odd','clothLater','clothShadow','clothShadow','wide','clothCsm','cloth'
  ];
  for(const toggle of [null,...grassSteps,...treeSteps,...clothSteps,'hologram','scanTime','denseScan','dimHolo','pinkHolo','behindBox','frontOnly','frontOnly','behindBox','pinkHolo','dimHolo','denseScan','scanTime','dissolve','edgeBloom','edgeBloom','dissolve','hologram','dissolve','casterOff','casterOff','thinEdge','thinEdge','edgeBloom','noEmbers','noEmbers','edgeBloom','noEmbers','noEmbers','erode','fineNoise','bend','shift','csm','casterOff','casterOff','gone','casterOff','casterOff','csm','casterOff','casterOff','gone','shift','bend','fineNoise','erode','dissolve','sss','amber','amber','backPoint','sss','sss','tightScatter','bendLight','bendLight','tightScatter','backPoint','backSpot','sss','sss','weakScatter','weakScatter','backSpot','shadow','shadow','csm','csm','propMaps','meshPom','relief','meshPom','relief','propMaps','sss','propMaps','meshPom','fixedUv','fixedUv','noCavity','noCavity','noMicroShadow','noMicroShadow','flatRelief','flatRelief','wetStone','wetStone','relief','odd','wide','tiledRelief','triplanar','meshPom','meshPom','triplanar','tiledRelief','relief','meshPom','propMaps','gradient','rim','highlight','highlight','coat','propMaps','triplanar','relief','bend','shift','probes','rebake','rebake','probes','shift','bend','relief','triplanar','propMaps','coat','rim','gradient','probes','swapProbes','swapProbes','rebake','skyOcclusion','skyOcclusion','rebake','probes','relief','relief','batchShadow','batchShadow','shift','batchShadow','batchShadow','skinShadow','skinShadow','bend','skinShadow','skinShadow','bend','extra','extra','pcf','csm','pcf','shift','bend','batchShadow','skinShadow','batchShadow','skinShadow','shadow','spot','points','polish','texture','lit','texture','mesh','depth','wire','depth','mesh','narrow','lit','shadow','csm','points','spot','extra','shift','bend','terrain','probes','swapProbes','swapProbes','rebake','skyOcclusion','skyOcclusion','rebake','probes','fogMask','fogMask','contrast','contrast','cliffs','cliffs','normals','normals','pom','pom','biome','biome','mips','mips','horizon','clouds','clouds','sky','sky','ambient','ambient','post','dof','farFocus','dofOrtho','farFocus','odd','dofOrtho','wide','taa','dof','dof','taa','dof','taa','cas','panTaa','motionVectors','panTaa','odd','wide','motionVectors','cas','taa','terrainSurface','terrainSurface','ao','multibounce','multibounce','aoOnly','aoRadius','aoRadius','odd','aoOnly','narrow','ao','fogMask','fogMask','bloom','bloom','fxaa','fxaa','grade','lens','reinhard','wide','reinhard','lens','grade','fxaa','fxaa','bloom','bloom','post','horizon','biome','biome','pom','pom','normals','normals','cliffs','cliffs','contrast','contrast','mips','mips','horizon','clouds','clouds','sky','sky','ambient','ambient','horizon','terrain','optics','particleFx','fxTime','fxTime','fxAge','fxAge','fxStill','fxStill','fxStretch','fxStretch','fxAlpha','fxAlpha','fxUnlit','fxUnlit','hideFire','hideFire','hideSmoke','hideSmoke','hideSpark','hideSpark','hideFrost','hideFrost','hideElectric','hideElectric','mist','ortho','glass','fxHard','fxHard','fallback','fallback','glass','ortho','mist','particleFx','ribbon','beamPulse','beamPulse','beamDim','beamAlpha','beamAlpha','beamPremul','beamPremul','beamDim','beamBloom','beamBloom','mist','ortho','glass','ribbon','ribbon','beamHard','beamHard','ortho','beamHard','beamHard','fallback','fallback','ortho','glass','ortho','mist','ribbon','dispersion','dispersion','frost','frost','soft','half','frost','narrow','frost','half','soft','ortho','soft','soft','mist','mist','glass','soft','soft','glass','fallback','fallback','ortho','effects','portal','portalRim','portalRim','portalWarp','portalWarp','phase','reduced','phase','reduced','portal','heat','shock','shield','pool','portal','portalRim','portalRim','portalWarp','portalWarp','phase','reduced','phase','reduced','portal','pool','shield','shock','heat','foam','foam','absorb','absorb','waves','waves','pool','pool','seam','seam','shield','shield','phase','heat','shock','heat','shock','reduced','shock','heat','shield','pool','pool','shield','heat','shock','wide','phase','reduced','seam','seam','foam','foam','heat','heat','shock','shock','effects','ocean','seaSurface','ripples','ripples','cascade','cascade','seaSurface','cascade','rapid','spray','spray','veil','wake','pulse','pulse','wake','veil','rapid','cascade','wake','wake','swell','swell','ripples','ripples','whitecaps','whitecaps','shoreline','shoreline','caustics','caustics','reflection','reflection','advance','dive','submerged','submerged','narrow','advance','submerged','submerged','dive','cascade','veil','rapid','spray','spray','rapid','veil','cascade','wake','wake','swell','swell','wide','ocean','decals','contact','stampAo','fog','localMist','fogOnly','fogShadow','fogCsm','fogCsm','fogShadow','fogOnly','analytic','analytic','localMist','decalOrtho','contact','contact','decalOrtho','fog','stampAo','contact','stampTexture','stampTexture','marks','marks','indicators','indicators','stepBlock','stepBlock','decalTime','decalFade','decalFade','decalOrtho','narrow','stepBlock','stepBlock','decalTime','indicators','marks','stampTexture','fog','localMist','odd','localMist','fog','narrow','stampTexture','marks','indicators','decalOrtho','surface','wet','wet','smooth','smooth','hiz','stepBlock','stepBlock','odd','decalOrtho','wide','stepBlock','stepBlock','decalOrtho','hiz','wet','wet','smooth','smooth','surface', 'ssr','reflect','reflect','only','accelerate','accelerate','traceHalf','traceHalf','only','gloss','panMirror','panMirror','gloss','rain','patchy','patchy','reflect','patchy','patchy','reflect','rain','ssr','decals','optics']){
    steps++;
    if(toggle==='narrow'||toggle==='wide'||toggle==='odd'){
      document.querySelector('main').style.width=toggle==='wide'?'':toggle==='odd'?'365px':'360px';
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    } else if(toggle){
      const input=document.getElementById(toggle);
      if(!input)throw new Error('Missing control '+toggle);
      input.click();
    }
    for(;;){
      await new Promise(resolve=>setTimeout(resolve,50));
      const panels=[...document.querySelectorAll('article')];
      if(panels.some(panel=>panel.dataset.state==='fail'))throw new Error(panels.map(p=>p.innerText).join(' / '));
      if(panels.length===2&&panels.every(panel=>panel.dataset.state==='pass')){
        if(document.getElementById('mesh').checked){
          const [a,b]=panels.map(p=>p.dataset.samples.split(',').map(Number));
          if(a.length!==54||b.length!==54)throw new Error('Missing samples');
          const error=Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
          if(error>10)throw new Error('RGB delta '+error+' after '+toggle+' / '+a+' vs '+b);
          const images=panels.map(p=>p.querySelector('canvas'));
          if(images[0].width!==images[1].width||images[0].height!==images[1].height)throw new Error('Mismatched viewports');
          if(toggle==='odd'&&images.some(image=>!(image.width%2&&image.height%2)))throw new Error('Expected odd depth dimensions '+images[0].width+'x'+images[0].height);
          if(toggle==='narrow'&&images.some(image=>image.clientWidth>360))throw new Error('Resize failed');
          const [gl,gpu]=images.map(image=>image.getContext('2d').getImageData(0,0,image.width,image.height).data);
          const lighting=toggle?.startsWith('grass')||toggle?.startsWith('cloth')||toggle?.startsWith('tree')||['particleFx','fxTime','fxAge','fxStill','fxStretch','fxAlpha','fxUnlit','fxHard','hideFire','hideSmoke','hideSpark','hideFrost','hideElectric','ribbon','beamHard','beamPulse','beamDim','beamAlpha','beamPremul','beamBloom','hologram','scanTime','denseScan','dimHolo','pinkHolo','behindBox','frontOnly','edgeBloom','dissolve','erode','noEmbers','thinEdge','fineNoise','gone','casterOff','sss','amber','backPoint','backSpot','tightScatter','bendLight','weakScatter','meshPom','fixedUv','noCavity','noMicroShadow','flatRelief','wetStone','tiledRelief','gradient','rim','highlight','coat','propMaps','triplanar','swapProbes','probes','rebake','skyOcclusion','dof','farFocus','dofOrtho','taa','cas','panTaa','motionVectors','contact','stampAo','fog','fogOnly','localMist','analytic','fogShadow','fogCsm','terrainSurface','ao','multibounce','aoOnly','aoRadius','rain','patchy','panMirror','ssr','reflect','only','accelerate','traceHalf','gloss','hiz','seaSurface','surface','wet','smooth','fogMask','cascade','rapid','spray','veil','pulse','decals','stampTexture','marks','indicators','stepBlock','decalTime','decalFade','decalOrtho','wake','ocean','swell','ripples','whitecaps','shoreline','caustics','reflection','advance','dive','submerged','effects','portal','portalWarp','portalRim','pool','waves','absorb','foam','shield','seam','heat','shock','phase','reduced','optics','glass','dispersion','frost','soft','mist','half','fallback','ortho','post','bloom','fxaa','grade','lens','reinhard','relief','mips','horizon','clouds','sky','ambient','terrain','contrast','cliffs','normals','pom','biome','shift','bend','batchShadow','skinShadow','extra','pcf','csm','shadow','spot','points'].includes(toggle);
          if(lighting){
            for(const [current,prior] of [[gl,priorGl],[gpu,priorGpu]]){
              let changed=0, columnChanges=0;
              const {width,height}=images[0];
              // In the orthographic view, map changed pixels back to the two rows of projection boxes.
              const pillar=toggle==='indicators'&&document.getElementById('stepBlock').checked;
              const cells=document.getElementById('decalOrtho').checked&&['stampTexture','marks','indicators'].includes(toggle)?new Uint32Array(10):null;
              const span=cells?2*Math.max(3.25,5.4*height/width)/height:0;
              const checkShadow=(toggle==='treeShadow'&&!document.getElementById(toggle).checked&&document.getElementById('treeCsm').checked)
                ||(toggle==='clothShadow'&&!document.getElementById(toggle).checked&&document.getElementById('clothCsm').checked)
                ||((toggle==='batchShadow'||toggle==='skinShadow')&&!document.getElementById(toggle).checked&&document.getElementById('csm').checked);
              const mask=checkShadow?new Uint8Array(current.length/4):null;
              const treeMotion=toggle==='treeTime'&&!document.getElementById('treeShadow').checked;
              let oak=0,pines=0;
              for(let i=0;i<current.length;i+=4){
                if(Math.abs(current[i]-prior[i])+Math.abs(current[i+1]-prior[i+1])+Math.abs(current[i+2]-prior[i+2])>5){
                  changed++;
                  if(treeMotion){
                    const x=(i/4%width)/width;
                    if(x<0.34)oak++;
                    if(x>0.5)pines++;
                  }
                  if(cells){
                    const x=((i/4)%width+0.5-width/2)*span;
                    const y=(Math.floor(i/4/width)+0.5-height/2)*span;
                    const col=Math.round(x/2);
                    if(Math.abs(col)<=2&&Math.abs(x-2*col)<0.86&&Math.abs(Math.abs(y)-1)<0.8)
                      cells[col+2+(y>0?5:0)]++;
                    if(pillar&&
                      Math.abs(x-1.83)<0.10&&y>0.02&&y<0.50)
                      throw new Error('Decal overwrote the pillar');
                  }
                  if(toggle==='ribbon'&&document.getElementById('ortho').checked){
                    // The lower arc crosses behind the column, the upper one passes in front.
                    const x=((i/4)%width+0.5-width/2)/height;
                    const y=(Math.floor(i/4/width)+0.5)/height;
                    if(x>0.32&&x<0.44&&y>0.56&&y<0.65)throw new Error('Ribbon overwrote the column');
                  }
                  if(toggle==='shock'||toggle==='heat'){
                    const x=((i/4)%width-width/2)/height;
                    const y=Math.floor(i/4/width)/height;
                    if(x>0.416&&x<0.429&&y>0.51&&y<0.55)throw new Error('Distortion overwrote foreground: '+toggle);
                  }
                  if(toggle==='soft'||toggle==='glass'){
                    const x=((i/4)%width-width/2)/height;
                    const y=Math.floor(i/4/width)/height;
                    if(toggle==='glass'&&x>-0.45&&x<-0.41&&y>0.52&&y<0.64)
                      throw new Error('Lens overwrote foreground');
                    if(toggle==='soft'&&x>0.32&&x<0.44&&y>0.23&&y<0.76)columnChanges++;
                  }
                  if(mask)mask[i/4]=1;
                }
              }
              if(treeMotion){
                const fixed=document.getElementById('treeStill').checked;
                if(oak<30||(fixed?pines!==0:pines<30))throw new Error('Tree motion: oak '+oak+', pines '+pines+', fixed '+fixed);
              }
              if(cells){
                const first=toggle==='marks'?1:toggle==='indicators'?7:0;
                const end=toggle==='marks'?7:toggle==='indicators'?10:1;
                for(let cell=first;cell<end;cell++)if(cells[cell]<10)
                  throw new Error('Missing decal pattern '+cell+' after '+toggle);
              }
              if(mask){
                const key=toggle+(current===gl?'GL':'GPU');
                const before=shadowMasks.get(key);
                if(before){
                  let moved=0;
                  for(let i=0;i<mask.length;i++)if(before[i]!==mask[i])moved++;
                  if(moved<10)throw new Error('Shadow did not follow pose: '+key);
                }
                shadowMasks.set(key,mask);
              }
              if(toggle==='soft'&&columnChanges<height)throw new Error('No depth fade at the column');
              if(toggle==='casterOff'&&document.getElementById('gone').checked){
                if(changed!==0)throw new Error('Fully dissolved mesh still casts a shadow');
                continue;
              }
              if(toggle==='meshPom'&&document.getElementById('triplanar').checked){
                if(changed!==0)throw new Error('Triplanar material changed with POM: '+changed);
                continue;
              }
              if(changed<10)throw new Error('No visible effect: '+toggle+' / '+changed);
            }
          }
          if(document.getElementById('meshPom').checked||document.getElementById('sss').checked){
            // Sample the wall outside the center material markers.
            const {width,height}=images[0];
            for(const x of [0.13,0.29,0.71,0.87])for(const y of [0.31,0.69]){
              const i=4*(Math.floor(y*height)*width+Math.floor(x*width));
              for(let c=0;c<3;c++){
                const diff=Math.abs(gl[i+c]-gpu[i+c]);
                if(diff>10)throw new Error('Wall mismatch '+diff+' at '+x+','+y+' after '+toggle);
                worst=Math.max(worst,diff);
              }
            }
          }
          priorGl=gl;priorGpu=gpu;
          let misses=0;
          for(let i=0;i<gl.length;i+=4){
            if(Math.max(Math.abs(gl[i]-gpu[i]),Math.abs(gl[i+1]-gpu[i+1]),Math.abs(gl[i+2]-gpu[i+2]))>10)misses++;
          }
          const fraction=misses*4/gl.length;
          if(fraction>0.005)throw new Error('Pixel mismatch fraction '+fraction+' at step '+steps+' after '+toggle+' on '+images[0].width+'x'+images[0].height);
          if(fraction>worstFraction){worstFraction=fraction;worstStep=steps+' '+toggle;}
          if(!lighting&&previous&&toggle!=='mesh'&&toggle!=='narrow'&&toggle!=='wide'&&toggle!=='odd'&&Math.max(...a.map((v,i)=>Math.abs(v-previous[i])))<5)throw new Error('No effect: '+toggle);
          previous=a;
          worst=Math.max(worst,error);
        }
        break;
      }
    }
  }
  return steps+' steps / Max pixels outside tolerance at '+worstStep+': '+(worstFraction*100).toFixed(4)+'% / Max material RGB delta: '+worst+' / '+[...document.querySelectorAll('article')].map(p=>p.innerText).join(' / ');
}
run().then(message=>send('pass',message),err=>send('fail',String(err)));
function send(status,message){fetch('/__result/'+status,{method:'POST',body:message});}
`;

await runBrowserCheck(
  new URL('../apps/playground/package.json', import.meta.url),
  'parity.html',
  runner,
  120000,
);
