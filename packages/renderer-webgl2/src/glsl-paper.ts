export const GLSL_PAPER = /* glsl */ `
// Stable on the sheet. A second offset impression breaks the hard silhouette.
float fibre(vec2 p){
  uvec2 q=uvec2(ivec2(floor(p)));
  uint h=q.x*1597334677u+q.y*3812015801u;
  h=(h^(h>>16u))*2246822519u;
  return float((h^(h>>13u))&65535u)/65535.0;
}
float tooth(vec2 p){
  vec2 cell=floor(p);
  vec2 f=fract(p);
  return mix(mix(fibre(cell),fibre(cell+vec2(1,0)),f.x),
             mix(fibre(cell+vec2(0,1)),fibre(cell+1.0),f.x),f.y);
}
float pigment(vec2 uv){
  return sqrt(max(0.0,dot(texture(u_sceneColor,uv).rgb,vec3(0.32,0.56,0.12))));
}
vec3 drawing(vec2 uv,vec2 size){
  vec2 pixel=floor(uv*size);
  vec2 p=pixel*810.0/max(size.y,600.0);
  float grain=fibre(pixel)-0.5;
  float drag=tooth(p*vec2(0.11,0.42))-0.5;
  float stain=tooth(p*0.008)*0.6+tooth(p*0.053)*0.4-0.5;
  float rough=tooth(p*0.24)-0.5;
  vec2 offset=vec2(rough,drag)*1.55+grain*0.56;
  vec2 q=uv+offset/size;
  vec2 dx=vec2(1.32,0.0)/size;
  vec2 dy=vec2(0.0,1.32)/size;
  float base=pigment(q);
  float h=abs(pigment(q+dx)-pigment(q-dx));
  float v=abs(pigment(q+dy)-pigment(q-dy));
  float contour=smoothstep(0.04,0.46,h+v);
  float ghost=abs(pigment(q-2.55*dx+dy)-base);
  float value=1.0-smoothstep(0.07,0.87,base);
  float jiggle=1.8*rough+0.6*drag+0.72*sin(p.y*0.082);
  float lead=smoothstep(0.38,0.97,sin(1.27*p.x+0.81*p.y+jiggle));
  float cross=smoothstep(0.56,0.99,sin(0.74*p.x-1.53*p.y+1.3*jiggle));
  float graphite=value*(0.22+0.32*value+0.34*lead+0.21*cross*value);
  float pressure=clamp(graphite+contour*0.82+ghost*0.34+value*(grain*0.27+drag*0.17),0.0,1.0);
  vec2 border=min(uv,1.0-uv);
  float age=exp(-min(border.x,border.y)*18.0);
  vec3 stock=vec3(0.984,0.92,0.779)+vec3(0.07,0.12,0.18)*(stain-age*0.64)+grain*0.078+drag*0.046;
  vec3 ochre=vec3(0.54,0.215,0.085);
  vec3 charcoal=vec3(0.14,0.085,0.056);
  vec3 mark=mix(ochre,charcoal,smoothstep(0.29,0.83,pressure+value*0.21));
  return mix(stock,mark,min(1.0,pressure*1.25));
}
`;
