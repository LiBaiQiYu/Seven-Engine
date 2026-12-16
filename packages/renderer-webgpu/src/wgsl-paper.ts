export const WGSL_PAPER = /* wgsl */ `
// Stable on the sheet. A second offset impression breaks the hard silhouette.
fn fibre(p:vec2f)->f32{
  let q=vec2u(vec2i(floor(p)));
  var h=q.x*1597334677u+q.y*3812015801u;
  h=(h^(h>>16u))*2246822519u;
  return f32((h^(h>>13u))&65535u)/65535.0;
}
fn tooth(p:vec2f)->f32{
  let cell=floor(p);
  let f=fract(p);
  return mix(mix(fibre(cell),fibre(cell+vec2f(1,0)),f.x),
             mix(fibre(cell+vec2f(0,1)),fibre(cell+1.0),f.x),f.y);
}
fn pigment(uv:vec2f)->f32{
  return sqrt(max(0.0,dot(readColor(vec2f(uv.x,1.0-uv.y)),vec3f(0.32,0.56,0.12))));
}
fn drawing(uv:vec2f,size:vec2f)->vec3f{
  let pixel=floor(uv*size);
  let p=pixel*810.0/max(size.y,600.0);
  let grain=fibre(pixel)-0.5;
  let drag=tooth(p*vec2f(0.11,0.42))-0.5;
  let stain=tooth(p*0.008)*0.6+tooth(p*0.053)*0.4-0.5;
  let rough=tooth(p*0.24)-0.5;
  let offset=vec2f(rough,drag)*1.55+grain*0.56;
  let q=uv+offset/size;
  let dx=vec2f(1.32,0.0)/size;
  let dy=vec2f(0.0,1.32)/size;
  let base=pigment(q);
  let h=abs(pigment(q+dx)-pigment(q-dx));
  let v=abs(pigment(q+dy)-pigment(q-dy));
  let contour=smoothstep(0.04,0.46,h+v);
  let ghost=abs(pigment(q-2.55*dx+dy)-base);
  let value=1.0-smoothstep(0.07,0.87,base);
  let jiggle=1.8*rough+0.6*drag+0.72*sin(p.y*0.082);
  let lead=smoothstep(0.38,0.97,sin(1.27*p.x+0.81*p.y+jiggle));
  let cross=smoothstep(0.56,0.99,sin(0.74*p.x-1.53*p.y+1.3*jiggle));
  let graphite=value*(0.22+0.32*value+0.34*lead+0.21*cross*value);
  let pressure=clamp(graphite+contour*0.82+ghost*0.34+value*(grain*0.27+drag*0.17),0.0,1.0);
  let border=min(uv,1.0-uv);
  let age=exp(-min(border.x,border.y)*18.0);
  let stock=vec3f(0.984,0.92,0.779)+vec3f(0.07,0.12,0.18)*(stain-age*0.64)+grain*0.078+drag*0.046;
  let ochre=vec3f(0.54,0.215,0.085);
  let charcoal=vec3f(0.14,0.085,0.056);
  let mark=mix(ochre,charcoal,smoothstep(0.29,0.83,pressure+value*0.21));
  return mix(stock,mark,min(1.0,pressure*1.25));
}
`;
