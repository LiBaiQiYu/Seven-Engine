export const WGSL_KERR = /* wgsl */ `
// Interpolate decoded primitives, never the bit fields.
struct Gas { thermal:vec3f, velocity:vec3f, light:vec3f, }
fn sampleZone(i:i32,j:i32,k:i32)->Gas{
 var zone=(clamp(i,0,7)*5+clamp(j,0,4))*10+(k+10)%10;
 var pair=u.disk[zone/2];
 var lane=(zone%2)*2;
 var x=u32(pair[lane]);
 var y=u32(pair[lane+1]);
 var gas=vec3f(f32(x&63u),f32((x>>6u)&63u),f32((x>>12u)&63u))/vec3f(40.0,3200.0,1200.0);
 var vel=(vec3f(f32(y&31u),f32((y>>5u)&15u),f32(x>>18u))-vec3f(16.0,8.0,32.0))/vec3f(48.0,48.0,36.0);
 var light=vec3f(f32((y>>9u)&31u),f32((y>>14u)&31u),f32(y>>19u))/23.0;
 return Gas(gas,vel,light*light);
}
fn blendGas(a:Gas,b:Gas,t:f32)->Gas{
 return Gas(mix(a.thermal,b.thermal,t),mix(a.velocity,b.velocity,t),mix(a.light,b.light,t));
}
fn planeGas(i:i32,j:i32,k:i32,f:vec2f)->Gas{
 return blendGas(blendGas(sampleZone(i,j,k),sampleZone(i,j,k+1),f.y),
                 blendGas(sampleZone(i,j+1,k),sampleZone(i,j+1,k+1),f.y),f.x);
}
fn gasAt(grid:vec3f)->Gas{
 var i=i32(floor(grid.x));
 var j=i32(floor(grid.y));
 var k=i32(floor(grid.z));
 var f=fract(grid);
 return blendGas(planeGas(i,j,k,f.yz),planeGas(i+1,j,k,f.yz),f.x);
}
// State = (1/r, unit direction before frame dragging). Mino parameter
// increases into the past. The Cartesian angular ODE is regular at the poles.
fn acceleration(x:vec4f,constants:vec4f)->vec4f{
 var z=x.w;
 var uInv=x.x;
 var radial=uInv*(constants.x+uInv*(constants.y+uInv*constants.z));
 var angular=(constants.x-constants.w*(1.0+2.0*z*z))*x.yzw+vec3f(0.0,0.0,constants.w*z);
 return vec4f(radial,angular);
}
fn dragging(uInv:f32,a:f32,ell:f32)->f32{
 return a*uInv*(2.0-a*ell*uInv)/max(0.001,1.0-uInv*(2.0-a*a*uInv));
}
fn sourceAt(light:vec3f,f:vec3f)->vec3f{
 var t=clamp(2.0*(f-1.0),vec3f(0.0),vec3f(2.0));
 return mix(mix(vec3f(light.x),vec3f(light.y),min(t,vec3f(1.0))),vec3f(light.z),max(t-1.0,vec3f(0.0)));
}
fn kerrSky(p:vec2f,screen:vec2f,flow:vec4f,spin:f32)->vec3f{
 var a=clamp(spin,-0.998,0.998);
 var a2=a*a;
 var si=0.98366661;
 var co=0.18;
 var alpha=p.x*5.19615242+2.0*a*si;
 var beta=p.y*5.19615242;
 var ell=-alpha*si;
 var q=beta*beta+co*co*(alpha*alpha-a2);
 var carter=q+(ell-a)*(ell-a);
 var coeff=vec4f(a2-ell*ell-q,3.0*carter,-2.0*a2*q,a2);
 var horizon=1.0/(1.0+sqrt(1.0-a2));
 var x=vec4f(0.0,si,0.0,co);
 var v=vec4f(1.0,-beta*co,alpha,beta*si);
 var baseStep=0.078/max(4.0,length(vec2f(alpha,beta)));
 var chi=0.0;
 var transmission=vec3f(1.0);
 var radiance=vec3f(0.0);
 var escaped=0.0;
 var turns=0.0;
 for(var n=0;n<300;n++){
  var h=baseStep;
  var radialStep=0.043*max(x.x,0.036)/max(0.01,abs(v.x));
  var verticalStep=0.032/max(0.1,abs(v.w));
  var nearGas=smoothstep(0.014,0.037,x.x)*(1.0-smoothstep(0.275,0.34,x.x))*(1.0-smoothstep(0.22,0.39,abs(x.w)));
  h=mix(h,min(h,min(radialStep,verticalStep)),nearGas);
  var k1=acceleration(x,coeff);
  var x2=x+0.5*h*v;
  var v2=v+0.5*h*k1;
  var k2=acceleration(x2,coeff);
  var mid=x+0.5*h*v2;
  var v3=v+0.5*h*k2;
  var k3=acceleration(mid,coeff);
  var x4=x+h*v3;
  var v4=v+h*k3;
  var k4=acceleration(x4,coeff);
  var endX=x+h/6.0*(v+2.0*v2+2.0*v3+v4);
  var endV=v+h/6.0*(k1+2.0*k2+2.0*k3+k4);
  var twist=h/6.0*(dragging(x.x,a,ell)+2.0*dragging(x2.x,a,ell)+2.0*dragging(mid.x,a,ell)+dragging(x4.x,a,ell));
  if(mid.x>0.04166667 && mid.x<0.27777778 && abs(mid.w)<0.45734){
   var r=1.0/mid.x;
   var lat=-asin(mid.w);
   var az=atan2(mid.z,mid.y)-chi-0.5*twist;
   var gas=gasAt(vec3f(log(r/3.6)*4.216918309719472-0.5,lat/0.19+2.0,az*1.59154943));
   var st=sqrt(1.0-mid.w*mid.w);
   var sigma=r*r+a2*mid.w*mid.w;
   var delta=r*r-2.0*r+a2;
   var big=(r*r+a2)*(r*r+a2)-a2*delta*st*st;
   var energy=(1.0-2.0*a*r*ell/big)*sqrt(big/(delta*sigma));
   var photon=vec3f(v3.x*r*r/sqrt(sigma*delta),v3.w/(st*sqrt(sigma)),ell*sqrt(sigma/big)/st);
   var g=sqrt(max(0.01,1.0-dot(gas.velocity,gas.velocity)))/max(0.01,energy-dot(photon,gas.velocity));
   var nu=vec3f(1.0,1.5,2.0)/g;
   var absorption=(0.32+6.0*gas.thermal.z)/(nu*nu);
   var extinction=absorption+0.045;
   var edge=smoothstep(3.6,4.8,r)*(1.0-smoothstep(17.0,24.0,r))*(1.0-smoothstep(0.29,0.475,abs(lat)));
   var phase=az-flow.y/(r*sqrt(r)+a)+1.7*log(r);
   var pattern=vec2f(cos(phase),sin(phase));
   var eddy=skyNoise(pattern*3.8+log(r)*4.0);
   var thread=skyNoise(vec2f(19.0*log(r)+eddy*1.65,pattern.x*3.0+lat*7.0));
   var height=lat+0.018*(eddy-0.5);
   var layer=exp(-height*height*685.0)+0.018*exp(-height*height*42.0);
   var depth=gas.thermal.x*edge*layer*sigma*h/g*(0.26+eddy*0.65+5.7*thread*thread*thread);
   var tr=exp(-extinction*depth);
   var planck=nu*nu*nu/(exp(min(vec3f(50.0),nu/max(0.001,90.0*gas.thermal.y)))-1.0);
   var source=(absorption*planck+0.045*sourceAt(gas.light,nu))/extinction;
   radiance+=transmission*(1.0-tr)*source*g*g*g;
   transmission*=tr;
  }
  var arc=h*sqrt(max(0.0,q+ell*ell));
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
 var xx=x.y*cos(chi)+x.z*sin(chi);
 var yy=x.z*cos(chi)-x.y*sin(chi);
 var offset=vec2f(yy,si*x.w-co*xx)*0.38;
 var src=screen+flow.w*offset+vec2f(flow.z,0.0);
 var sky=mix(vec3f(0.00032,0.0004,0.0014),deepSpace(src),escaped);
 var gain=smoothstep(5.8,10.5,turns);
 return transmission*sky+radiance*vec3f(7.5,3.25,1.42)*(1.0+gain*3.0)+orbitalDust(p,flow.y/1.5)*0.42;
}
`;
