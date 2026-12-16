export const GLSL_SEASCAPE = /* glsl */ `
vec3 seascape(vec2 p,vec2 sun,float time,float drift,vec3 haze,vec3 sky){
  // Compress the plane at the horizon and attenuate unresolved capillaries.
  float z=1.0/(p.y+0.065);
  vec2 uv=vec2(2.2*p.x*z+drift*3.1,z*4.2);
  float chop=skyNoise(uv*vec2(1.3,1.8)+vec2(-0.45,0.62)*time);
  float swell=skyNoise(uv*vec2(0.73,1.28)+vec2(0.22,0.47)*time+0.48*chop);
  float ripple=skyNoise(uv*vec2(4.8,5.6)+vec2(-0.55,1.6)*time+1.8*swell);
  float fine=skyNoise(uv*vec2(11.0,13.0)+vec2(1.1,2.1)*time+2.7*chop);
  float t=smoothstep(0.01,0.15,p.y);
  float slope=0.54*swell+0.23*chop+0.17*ripple+0.06*fine;
  vec3 deep=mix(sky*vec3(0.24,0.46,0.54),vec3(0.007,0.29,0.39),smoothstep(0.0,0.34,p.y));
  vec3 light=mix(deep,vec3(0.05,0.67,0.57),smoothstep(0.37,0.84,slope)*t);
  vec3 face=mix(light,vec3(0.008,0.21,0.36),0.4*smoothstep(0.55,0.73,chop));
  float wave=sin(uv.y*4.5+time*2.65+chop*3.7+1.9*swell);
  float foam=smoothstep(0.747,0.835,slope+0.13*(fine-0.5)+0.094*wave)*smoothstep(0.14,0.45,p.y);
  vec3 water=mix(face,haze,0.86*exp(-p.y*30.0));
  float delta=(p.x-sun.x)/(0.055+0.42*p.y+0.16*sun.y);
  float glitter=exp(-1.9*delta*delta);
  float crest=0.48*ripple+0.26*fine+0.26*chop;
  float spark=smoothstep(0.78-0.215*glitter,0.87-0.22*glitter,crest+0.065*wave);
  vec3 sunlit=vec3(1.0,0.92,0.67)*glitter*(0.21+1.52*spark);
  return mix(water,vec3(0.83,1.0,1.0),foam)+sunlit+spark*vec3(0.52,0.67,0.67)*smoothstep(0.008,0.05,p.y);
}
`;
