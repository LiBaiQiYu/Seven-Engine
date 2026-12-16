export const GLSL_KERR = /* glsl */ `
// Interpolate decoded primitives, never the bit fields.
struct Gas {
 vec3 thermal;
 vec3 velocity;
 vec3 light;
};
Gas sampleZone(int i,int j,int k){
 int zone=(clamp(i,0,7)*5+clamp(j,0,4))*10+(k+10)%10;
 vec4 pair=u_disk[zone/2];
 int lane=(zone%2)*2;
 uint x=uint(pair[lane]);
 uint y=uint(pair[lane+1]);
 vec3 gas=vec3(float(x&63u),float((x>>6u)&63u),float((x>>12u)&63u))/vec3(40.0,3200.0,1200.0);
 vec3 vel=(vec3(float(y&31u),float((y>>5u)&15u),float(x>>18u))-vec3(16.0,8.0,32.0))/vec3(48.0,48.0,36.0);
 vec3 light=vec3(float((y>>9u)&31u),float((y>>14u)&31u),float(y>>19u))/23.0;
 return Gas(gas,vel,light*light);
}
Gas blendGas(Gas a,Gas b,float t){
 return Gas(mix(a.thermal,b.thermal,t),mix(a.velocity,b.velocity,t),mix(a.light,b.light,t));
}
Gas planeGas(int i,int j,int k,vec2 f){
 return blendGas(blendGas(sampleZone(i,j,k),sampleZone(i,j,k+1),f.y),
                 blendGas(sampleZone(i,j+1,k),sampleZone(i,j+1,k+1),f.y),f.x);
}
Gas gasAt(vec3 grid){
 int i=int(floor(grid.x));
 int j=int(floor(grid.y));
 int k=int(floor(grid.z));
 vec3 f=fract(grid);
 return blendGas(planeGas(i,j,k,f.yz),planeGas(i+1,j,k,f.yz),f.x);
}
// State = (1/r, unit direction before frame dragging). Mino parameter
// increases into the past. The Cartesian angular ODE is regular at the poles.
vec4 acceleration(vec4 x,vec4 constants){
 float z=x.w;
 float uInv=x.x;
 float radial=uInv*(constants.x+uInv*(constants.y+uInv*constants.z));
 vec3 angular=(constants.x-constants.w*(1.0+2.0*z*z))*x.yzw+vec3(0.0,0.0,constants.w*z);
 return vec4(radial,angular);
}
float dragging(float uInv,float a,float ell){
 return a*uInv*(2.0-a*ell*uInv)/max(0.001,1.0-uInv*(2.0-a*a*uInv));
}
vec3 sourceAt(vec3 light,vec3 f){
 vec3 t=clamp(2.0*(f-1.0),vec3(0.0),vec3(2.0));
 return mix(mix(vec3(light.x),vec3(light.y),min(t,vec3(1.0))),vec3(light.z),max(t-1.0,vec3(0.0)));
}
vec3 kerrSky(vec2 p,vec2 screen,vec4 flow,float spin){
 float a=clamp(spin,-0.998,0.998);
 float a2=a*a;
 float si=0.98366661;
 float co=0.18;
 float alpha=p.x*5.19615242+2.0*a*si;
 float beta=p.y*5.19615242;
 float ell=-alpha*si;
 float q=beta*beta+co*co*(alpha*alpha-a2);
 float carter=q+(ell-a)*(ell-a);
 vec4 coeff=vec4(a2-ell*ell-q,3.0*carter,-2.0*a2*q,a2);
 float horizon=1.0/(1.0+sqrt(1.0-a2));
 vec4 x=vec4(0.0,si,0.0,co);
 vec4 v=vec4(1.0,-beta*co,alpha,beta*si);
 float baseStep=0.078/max(4.0,length(vec2(alpha,beta)));
 float chi=0.0;
 vec3 transmission=vec3(1.0);
 vec3 radiance=vec3(0.0);
 float escaped=0.0;
 float turns=0.0;
 for(int n=0;n<300;n++){
  float h=baseStep;
  float radialStep=0.043*max(x.x,0.036)/max(0.01,abs(v.x));
  float verticalStep=0.032/max(0.1,abs(v.w));
  float nearGas=smoothstep(0.014,0.037,x.x)*(1.0-smoothstep(0.275,0.34,x.x))*(1.0-smoothstep(0.22,0.39,abs(x.w)));
  h=mix(h,min(h,min(radialStep,verticalStep)),nearGas);
  vec4 k1=acceleration(x,coeff);
  vec4 x2=x+0.5*h*v;
  vec4 v2=v+0.5*h*k1;
  vec4 k2=acceleration(x2,coeff);
  vec4 mid=x+0.5*h*v2;
  vec4 v3=v+0.5*h*k2;
  vec4 k3=acceleration(mid,coeff);
  vec4 x4=x+h*v3;
  vec4 v4=v+h*k3;
  vec4 k4=acceleration(x4,coeff);
  vec4 endX=x+h/6.0*(v+2.0*v2+2.0*v3+v4);
  vec4 endV=v+h/6.0*(k1+2.0*k2+2.0*k3+k4);
  float twist=h/6.0*(dragging(x.x,a,ell)+2.0*dragging(x2.x,a,ell)+2.0*dragging(mid.x,a,ell)+dragging(x4.x,a,ell));
  if(mid.x>0.04166667 && mid.x<0.27777778 && abs(mid.w)<0.45734){
   float r=1.0/mid.x;
   float lat=-asin(mid.w);
   float az=atan(mid.z,mid.y)-chi-0.5*twist;
   Gas gas=gasAt(vec3(log(r/3.6)*4.216918309719472-0.5,lat/0.19+2.0,az*1.59154943));
   float st=sqrt(1.0-mid.w*mid.w);
   float sigma=r*r+a2*mid.w*mid.w;
   float delta=r*r-2.0*r+a2;
   float big=(r*r+a2)*(r*r+a2)-a2*delta*st*st;
   float energy=(1.0-2.0*a*r*ell/big)*sqrt(big/(delta*sigma));
   vec3 photon=vec3(v3.x*r*r/sqrt(sigma*delta),v3.w/(st*sqrt(sigma)),ell*sqrt(sigma/big)/st);
   float g=sqrt(max(0.01,1.0-dot(gas.velocity,gas.velocity)))/max(0.01,energy-dot(photon,gas.velocity));
   vec3 nu=vec3(1.0,1.5,2.0)/g;
   vec3 absorption=(0.32+6.0*gas.thermal.z)/(nu*nu);
   vec3 extinction=absorption+0.045;
   float edge=smoothstep(3.6,4.8,r)*(1.0-smoothstep(17.0,24.0,r))*(1.0-smoothstep(0.29,0.475,abs(lat)));
   float phase=az-flow.y/(r*sqrt(r)+a)+1.7*log(r);
   vec2 pattern=vec2(cos(phase),sin(phase));
   float eddy=skyNoise(pattern*3.8+log(r)*4.0);
   float thread=skyNoise(vec2(19.0*log(r)+eddy*1.65,pattern.x*3.0+lat*7.0));
   float height=lat+0.018*(eddy-0.5);
   float layer=exp(-height*height*685.0)+0.018*exp(-height*height*42.0);
   float depth=gas.thermal.x*edge*layer*sigma*h/g*(0.26+eddy*0.65+5.7*thread*thread*thread);
   vec3 tr=exp(-extinction*depth);
   vec3 planck=nu*nu*nu/(exp(min(vec3(50.0),nu/max(0.001,90.0*gas.thermal.y)))-1.0);
   vec3 source=(absorption*planck+0.045*sourceAt(gas.light,nu))/extinction;
   radiance+=transmission*(1.0-tr)*source*g*g*g;
   transmission*=tr;
  }
  float arc=h*sqrt(max(0.0,q+ell*ell));
  turns+=arc;
  if(endX.x<=0.0){
   turns-=arc*(-endX.x)/(x.x-endX.x);
   x=mix(x,endX,x.x/(x.x-endX.x));
   escaped=1.0;
   break;
  }
  if(endX.x>=horizon){break;}
  x=endX;
  v=endV;
  chi+=twist;
 }
 float xx=x.y*cos(chi)+x.z*sin(chi);
 float yy=x.z*cos(chi)-x.y*sin(chi);
 vec2 offset=vec2(yy,si*x.w-co*xx)*0.38;
 vec2 src=screen+flow.w*offset+vec2(flow.z,0.0);
 vec3 sky=mix(vec3(0.00032,0.0004,0.0014),deepSpace(src),escaped);
 float gain=smoothstep(5.8,10.5,turns);
 return transmission*sky+radiance*vec3(7.5,3.25,1.42)*(1.0+gain*3.0)+orbitalDust(p,flow.y/1.5)*0.42;
}
`;
