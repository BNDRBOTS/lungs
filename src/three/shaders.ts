export const NOISE = /* glsl */ `
float hash11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float hash31(vec3 p){ p = fract(p*.1031); p += dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=.5; } return s; }
`;

const CYAN = 'vec3(0.32, 0.84, 0.9)';
const MAG = 'vec3(0.94, 0.38, 0.63)';

/* ------------------------------------------------------------------ */
/* The ribbed bronchial tunnel: lit by two coloured head-lamps         */
/* ------------------------------------------------------------------ */
export const tubeVert = /* glsl */ `
attribute float aOpen;
attribute float aRib;
uniform float uBreath;
varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying float vOpen; varying float vRib;
void main(){
  vec3 p = position + normal * 0.07 * uBreath;
  vec4 w = modelMatrix * vec4(p,1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix)*normal); vUv = uv; vOpen = aOpen; vRib = aRib;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const tubeFrag = /* glsl */ `
${NOISE}
uniform vec3 uCam; uniform vec3 uRight; uniform vec3 uUp;
uniform float uTime; uniform float uAudio; uniform float uBreath;
varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying float vOpen; varying float vRib;
const vec3 CY = ${CYAN};
const vec3 MG = ${MAG};

vec3 lamp(vec3 lp, vec3 lc, vec3 N, vec3 V, vec3 alb, float rough){
  vec3 L = lp - vW; float d2 = dot(L,L); L = normalize(L);
  float diff = max(dot(N,L),0.);
  vec3 H = normalize(L+V);
  float spec = pow(max(dot(N,H),0.), mix(38.,10.,rough)) * (1.-rough*.6);
  float att = 1./(1.+d2*0.02);
  return lc * (alb*diff*2.6 + spec*0.85) * att;
}

void main(){
  float f = fract(vUv.y / vRib);
  float ribD = min(f, 1.-f);              // 0 on rib crest
  // windows (cage) -----------------------------------------------------
  if (vOpen > 0.001) {
    // Fine divisions with softened edges: the cage reads as woven mesh, not punched squares.
    float ca = floor(vUv.x * 40.);
    float cs = floor(vUv.y / vRib);
    float fa = fract(vUv.x * 40.);
    float edge = max(fwidth(fa), fwidth(ribD));
    float longitudinal = 1.0 - smoothstep(0.07 - edge, 0.07 + edge, min(fa, 1.0 - fa));
    float circumferential = 1.0 - smoothstep(0.17 - edge, 0.17 + edge, ribD);
    float strut = max(longitudinal, circumferential);
    if (strut < 0.5 && hash21(vec2(ca, cs)) < vOpen) discard;
  }
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  if (dot(N,V) < 0.) N = -N;

  float n  = fbm(vW*0.55);
  float n2 = fbm(vW*3.1 + 7.);
  float wear = smoothstep(.42,.78,n + (n2-.5)*.35);
  vec3 alb = mix(vec3(.05,.055,.065), vec3(.175,.185,.205), wear) * (.6 + .8*n2);
  alb = mix(alb, vec3(.012), smoothstep(.5,0.,ribD)*.35);          // grease in the grooves
  float rough = mix(.58, .92, wear);
  // micro pitting: fine surface detail that holds up in close flight without new geometry
  float pit = vnoise(vW*14.);
  alb *= .82 + .36*pit;
  rough = clamp(rough + (pit-.5)*.35, .45, 1.);

  vec3 col = alb * 0.045;
  vec3 lc = uCam - uRight*2.4 + uUp*.5;
  vec3 lm = uCam + uRight*2.4 + uUp*.5;
  col += lamp(lc, CY, N, V, alb, rough) * (1.+uBreath*.4);
  col += lamp(lm, MG, N, V, alb, rough) * (1.+uBreath*.4);
  float fres = pow(1.-max(dot(N,V),0.), 3.);
  col += fres * mix(CY, MG, smoothstep(-.5,.5,dot(N,uRight))) * .12 / (1.+distance(uCam,vW)*.05);

  // emissive signal strips ------------------------------------------------
  float sid = floor(vUv.x * 28.);
  float sh = hash11(sid + 3.7);
  float sf = abs(fract(vUv.x*28.) - .5);
  if (sh > .74) {
    float wstrip = smoothstep(.09, .05, sf);
    vec3 sc = sh > .87 ? CY : MG;
    float p = pow(.5 + .5*sin(vUv.y*(.35+sh*.4) - uTime*(1.6+sh*5.) + sh*40.), 9.);
    col += sc * wstrip * (.16 + 1.9*p*(.7+uAudio*2.));
  }
  // radio-wave rings travelling the bore
  float band = pow(.5 + .5*sin(vUv.y*.21 - uTime*1.7), 30.);
  col += mix(CY, MG, smoothstep(.2,.8,fract(vUv.x + .1*sin(vUv.y*.05)))) * band * smoothstep(.45,.0,ribD) * (0.55+uAudio*2.);

  float dist = distance(uCam, vW);
  col *= exp(-dist*.011);
  gl_FragColor = vec4(col, 1.);
}`;

/* ------------------------------------------------------------------ */
/* Signal cables                                                        */
/* ------------------------------------------------------------------ */
export const cableVert = /* glsl */ `
attribute vec3 aColor; attribute float aLen; attribute float aSeed;
varying vec3 vC; varying float vL; varying float vS; varying vec2 vUv; varying vec3 vW; varying vec3 vN;
void main(){
  vC = aColor; vL = aLen; vS = aSeed; vUv = uv;
  vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; vN = normalize(mat3(modelMatrix)*normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const cableFrag = /* glsl */ `
uniform float uTime; uniform float uAudio; uniform vec3 uCam;
varying vec3 vC; varying float vL; varying float vS; varying vec2 vUv; varying vec3 vW; varying vec3 vN;
void main(){
  float p = pow(.5 + .5*sin(vUv.x*vL*.9 - uTime*(2.+vS*4.) + vS*60.), 10.);
  float core = .4 + .6*pow(max(dot(normalize(vN), normalize(uCam - vW)),0.), 1.5);
  vec3 col = vC * (.35*core + 2.4*p*(.7+uAudio*2.));
  col *= exp(-distance(uCam,vW)*.006);
  gl_FragColor = vec4(col, 1.);
}`;

/* ------------------------------------------------------------------ */
/* Radio rings (horizontal ground rings + vertical backdrop)             */
/* ------------------------------------------------------------------ */
export const ringVert = /* glsl */ `
varying vec2 vP;
uniform float uSize;
void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`;
export const ringFrag = /* glsl */ `
uniform float uTime; uniform float uAudio; uniform float uAlpha; uniform float uBreath; uniform float uSize; uniform float uDensity;
varying vec2 vP;
const vec3 CY = ${CYAN};
const vec3 MG = ${MAG};
void main(){
  float r = length(vP);
  float a = atan(vP.y, vP.x);
  float rr = r * uDensity - uTime*.45;
  float line = smoothstep(.1, .0, abs(fract(rr) - .5) - .42);
  float seg = step(.35, fract(a*9.55 + floor(rr)*.37 + sin(floor(rr))*3.));
  float broad = smoothstep(.1, .0, abs(fract(r*uDensity*.25 - uTime*.2 - uBreath*.15) - .5) - .46);
  float fade = smoothstep(uSize, uSize*.15, r) * smoothstep(3., 14., r);
  vec3 c = mix(CY, MG, smoothstep(-.5,.5, cos(a*1.0 + 0.4)));
  float v = (line*seg*.55 + broad*.9) * fade * uAlpha * (.55+uAudio*1.6+uBreath*.4);
  gl_FragColor = vec4(c*v, 1.);
}`;

/* ------------------------------------------------------------------ */
/* Radio-wave landscape                                                  */
/* ------------------------------------------------------------------ */
const terrainHeight = /* glsl */ `
${NOISE}
uniform float uTime; uniform float uAudio; uniform float uBreath;
float ridge(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s += a*(1.-abs(vnoise(p)*2.-1.)); p*=2.1; a*=.5; } return s; }
float heightAt(vec2 p){
  float r = length(p);
  float mount = pow(ridge(vec3(p.x*.012, 0., p.y*.012)), 2.2);
  float lane = smoothstep(18., 90., abs(p.x*.85 + sin(p.y*.02)*14.));
  float h = mount * 42. * (.2 + lane);
  // spectrum jitter: every row behaves like a radio trace
  float spec = sin(p.x*.9 + uTime*2.2 + p.y*.31) * .5 + sin(p.x*2.3 - uTime*3.1 + p.y*.17) * .3 + sin(p.x*5.1 + uTime*5.0)*.2;
  h += spec * (.8 + uAudio*3.2) * smoothstep(8., 40., r) * (.5 + mount*1.8);
  // broadcast ripples emanating from the lung
  h += sin(r*.32 - uTime*2.0) * exp(-r*.012) * (2.2 + uBreath*2.4 + uAudio*4.);
  return h;
}`;
export const terrainVert = /* glsl */ `
${terrainHeight}
varying float vH; varying vec3 vW; varying float vX;
void main(){
  vec3 p = position;
  float h = heightAt(p.xz);
  p.y += h; vH = h;
  vec4 w = modelMatrix * vec4(p,1.); vW = w.xyz; vX = p.x;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const terrainLineFrag = /* glsl */ `
uniform vec3 uCam; uniform float uVis;
varying float vH; varying vec3 vW; varying float vX;
const vec3 CY = ${CYAN};
const vec3 MG = ${MAG};
void main(){
  vec3 c = mix(CY, MG, smoothstep(-70., 70., vX + sin(vW.z*.03)*35.));
  float d = distance(uCam, vW);
  float b = (.35 + clamp(vH,0.,40.)*.07) * exp(-d*.0085) * uVis;
  gl_FragColor = vec4(c * b * 1.7, 1.);
}`;
export const terrainFillFrag = /* glsl */ `
void main(){ gl_FragColor = vec4(0.,0.,0.,1.); }`;

/* ------------------------------------------------------------------ */
/* Dust / spores / sparks                                                */
/* ------------------------------------------------------------------ */
export const pointsVert = /* glsl */ `
attribute float aSeed; attribute vec3 aColor; attribute float aSize;
uniform float uTime; uniform float uPx; uniform float uAudio;
varying vec3 vC; varying float vA;
void main(){
  vec3 p = position;
  p += vec3(sin(uTime*.11 + aSeed*20.), cos(uTime*.13 + aSeed*31.), sin(uTime*.07 + aSeed*12.)) * 2.2;
  vec4 mv = modelViewMatrix * vec4(p,1.);
  gl_Position = projectionMatrix * mv;
  float tw = .55 + .45*sin(uTime*(1.+aSeed*3.) + aSeed*50.);
  gl_PointSize = clamp(aSize * uPx * (60. / -mv.z) * (1. + uAudio*.8), 1., 26.);
  vC = aColor; vA = tw * smoothstep(1.5, 8., -mv.z);
}`;
export const pointsFrag = /* glsl */ `
varying vec3 vC; varying float vA;
void main(){
  vec2 q = gl_PointCoord - .5; float d = length(q);
  float a = smoothstep(.5, .0, d); a *= a;
  gl_FragColor = vec4(vC * a * vA, 1.);
}`;

/* ------------------------------------------------------------------ */
/* Dripping paint streaks                                                */
/* ------------------------------------------------------------------ */
export const dripVert = /* glsl */ `
attribute float aT; attribute float aLen; attribute float aSeed; attribute vec3 aColor;
uniform float uTime;
varying vec3 vC; varying float vT; varying float vS;
void main(){
  vec3 p = position;
  float len = aLen * (.55 + .45*sin(uTime*(.4+aSeed) + aSeed*20.));
  p.y -= aT * len;
  vC = aColor; vT = aT; vS = aSeed;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
}`;
export const dripFrag = /* glsl */ `
varying vec3 vC; varying float vT; varying float vS;
uniform float uAudio;
void main(){
  float a = pow(1. - vT, 1.3) + vT*.9*step(.5,fract(vS*7.));
  gl_FragColor = vec4(vC * a * (0.38 + uAudio*0.7), 1.);
}`;

/* ------------------------------------------------------------------ */
/* Final grade: aberration, contrast peaking, grain, vignette            */
/* ------------------------------------------------------------------ */
export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as unknown },
    uTime: { value: 0 },
    uAber: { value: 0.02 },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uAber; uniform float uFlash;
    varying vec2 vUv;
    float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
    void main(){
      vec2 c = vUv - .5; float r = dot(c,c);
      vec2 off = c * (r*uAber*2.2 + .0006);
      vec3 col = vec3(texture2D(tDiffuse, vUv+off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv-off).b);
      // contrast peaking: crush blacks, drive highlights
      col = max(col - .012, 0.);
      vec3 s = col*col*(3.-2.*col);
      col = mix(col, s, .55);
      col = pow(col, vec3(1.06));
      // saturation push (kept restrained: the palette carries the mood, not the grade)
      float l = dot(col, vec3(.299,.587,.114));
      col = mix(vec3(l), col, 1.0);
      // grain + speckle (poster dust), held subtle
      vec2 px = gl_FragCoord.xy;
      float g = h(px + fract(uTime)*91.7) - .5;
      col += g * .032 * (1.-l*.6);
      float sp = step(.99965, h(floor(px*.5) + floor(uTime*10.)*3.1));
      col += sp * .14 * vec3(.9,.95,1.);
      // scanline whisper
      col *= .985 + .015*sin(px.y*3.14159);
      col *= 1. - smoothstep(.12,.62,r)*.8;
      col += uFlash * vec3(.0,.04,.05);
      gl_FragColor = vec4(col, 1.);
    }`,
};
