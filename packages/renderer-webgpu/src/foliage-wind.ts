import type { FoliageWindParams, WindConfig } from '@ure/renderer-core';
import { put } from './uniform-helpers';

export const WIND_FLOATS = 24;

/** The last six vectors of the main and shadow blocks have the same layout. */
export function packFoliageWind(
  dst: Float32Array,
  wind: WindConfig | undefined,
  params: FoliageWindParams | null | undefined,
): boolean {
  if (!wind?.enabled || !params) return false;
  const start = dst.length - WIND_FLOATS;
  const dir = wind.direction;
  put(dst, start, dir.x, dir.y, dir.z, params.phaseOffset);
  put(dst, start + 4, wind.speed, wind.gustStrength, wind.gustFrequency, wind.time);
  put(
    dst,
    start + 8,
    params.trunkStrength,
    params.branchStrength,
    params.flutterStrength,
    params.treeHeight,
  );
  for (let i = 0; i < 2; i++) {
    const impulse = wind.impulses[i];
    put(
      dst,
      start + 12 + i * 4,
      impulse?.x ?? 0,
      impulse?.y ?? 0,
      impulse?.z ?? 0,
      impulse?.radius ?? 0,
    );
    dst[start + 20 + i * 2] = impulse?.strength ?? 0;
    dst[start + 21 + i * 2] = impulse?.progress ?? 0;
  }
  return true;
}

/** Same world displacement in the main pass and each shadow cascade (ADR-0023). */
export const WGSL_FOLIAGE = /* wgsl */ `
override foliageEnabled:bool = false;
struct FoliageWind {
  directionPhase:vec4f, gust:vec4f, tree:vec4f,
  impulses:array<vec4f,2>, strengthProgress:vec4f,
}
fn foliageWorld(model:mat4x4f, local:vec4f, wind:FoliageWind)->vec4f {
  let world=model*local;
  if(!foliageEnabled){return world;}
  let speed=wind.gust.x;
  let time=wind.gust.w;
  let phase=wind.directionPhase.w;
  let height=max(wind.tree.w,0.5);
  let h=clamp(local.y/height,0.0,1.35);
  let dir=normalize(wind.directionPhase.xyz+vec3f(0.0001,0,0));
  let side=vec3f(-dir.z,0,dir.x);
  let along=dot(model[3].xz,dir.xz);
  let wave=0.5+0.5*sin(along*0.18-time*(1.5+speed*0.22)*wind.gust.z+phase);
  let magnitude=speed*0.14*(1.0+(wave-0.35)*wind.gust.y);

  let bend=pow(h,1.8)*wind.tree.x*magnitude;
  let sway=sin(time*(1.6+speed*0.14)+phase+along*0.12);
  var delta=dir*(bend*(0.72+0.38*sway))+side*(bend*0.24*cos(time*1.15+phase*1.7));
  let branchPhase=dot(local.xz,vec2f(1.9,2.3))+phase*2.1;
  let branchWave=sin(time*(2.8+speed*0.22)+branchPhase);
  let radial=clamp(length(local.xz)/max(height*0.45,0.5),0.0,1.5);
  let branch=radial*smoothstep(0.18,0.72,h)*wind.tree.y;
  delta+=dir*(branch*magnitude*0.55*branchWave);
  delta.y-=abs(delta.x)*0.08+abs(delta.z)*0.08;

  let mask=smoothstep(0.24,0.85,h)*wind.tree.z;
  let a=sin(world.x*4.3+world.z*3.7+time*(5.5+speed*0.45));
  let b=cos(world.y*5.1-world.x*3.2+time*(4.8+speed*0.38));
  delta+=vec3f(a,b*0.65,-a*0.7+b*0.5)*(mask*(0.12+magnitude*0.35));

  for(var i=0;i<2;i++){
    let impulse=wind.impulses[i];
    let r=impulse.w;
    let strength=wind.strengthProgress[2*i];
    if(r<=0.05 || strength<=0.001){continue;}
    let d=world.xyz-impulse.xyz;
    let dist=length(d);
    if(dist>=r || dist<=0.0001){continue;}
    let progress=wind.strengthProgress[2*i+1];
    let x=(dist-progress*r)/max(r*0.28,0.25);
    let ring=exp(-x*x);
    let envelope=(1.0-progress)*(1.0-dist/r);
    let push=strength*(0.35*envelope+0.75*ring*(1.0-progress))*pow(h,1.35)*0.14;
    delta+=d/dist*push;
  }
  return vec4f(world.xyz+delta,world.w);
}
`;
