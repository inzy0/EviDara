import{H as A,p as se,n as P,M as x,S as ae,l as W,c as Y,h as K,I as T,a as X,P as w,b as le,d as ne}from"./index-BnHFmL9I.js";const ue=`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,ie=`
precision highp float;
uniform vec2 uRes;
uniform float uTime, uH, uQ, uPhase, uScroll;
uniform vec3 uSun;      // x, y (screen units), radius
uniform vec3 uMoon;     // x, y, alpha
uniform vec3 uZen, uHor, uGlow, uWater, uCLit, uCShade, uLine;
uniform vec4 uA;        // stars, starEdge, mist, cloud
uniform vec4 uB;        // pulseAmp, unused, lineGlow, rise
uniform vec2 uPtr;      // pointer, -1..1, smoothed

float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p, float oct) {
  float s = 0., a = .5;
  for (int i = 0; i < 6; i++) { if (float(i) >= oct) break; s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= .5; }
  return s;
}
float g(float x, float c, float w) { float d = (x - c) / w; return exp(-d * d); }
// one beat of a calm, stylised rhythm (decorative only)
float beat(float t) { return .14 * g(t, .16, .035) - .2 * g(t, .33, .012) + 1. * g(t, .37, .011) - .32 * g(t, .41, .013) + .26 * g(t, .62, .05); }

// sky colour without clouds or stars (also used for the water reflection)
vec3 skyBase(vec2 p, vec2 sun, float sunVis) {
  float h = clamp((p.y - uH) / (.5 - uH), 0., 1.);
  vec3 c = mix(uHor, uZen, pow(h, .55));
  vec2 d = p - sun; float r = length(d * vec2(.62, 1.));
  float k = clamp(1.25 - dot(uHor, vec3(.2126, .7152, .0722)), .35, 1.);   // a bright horizon needs less added glow
  c += uGlow * (exp(-r * 3.2) * .5 + exp(-r * 11.) * .45) * sunVis * k;
  c += uGlow * exp(-max(p.y - uH, 0.) * 13.) * exp(-abs(p.x - sun.x) * 1.4) * .42 * smoothstep(-.32, .02, sun.y - uH) * k;
  return c;
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 p = (fc - .5 * uRes) / uRes.y;
  float halfW = .5 * uRes.x / uRes.y;
  vec2 sun = vec2(uSun.x * halfW, uH + uSun.y) + uPtr * vec2(.006, .004);
  float sunUp = sun.y - uH;
  float sunVis = smoothstep(-.3, .04, sunUp);
  vec3 sunCore = mix(uGlow, vec3(1., .98, .93), .55);
  float rise = uB.w;

  // the horizon line, a slow pulse that lives on the horizon
  float u = p.x / halfW * 1.6 - uPhase;
  float env = smoothstep(1.02, .7, abs(p.x / halfW));
  float lineY = uH + uB.x * beat(fract(u)) * env;
  lineY += rise * (max(sunUp - uSun.z, 0.) + .014) * g(p.x, sun.x, .035);   // the peak the sun lifts out of

  vec3 col;
  if (p.y >= uH) {
    // ---- sky
    col = skyBase(p, sun, sunVis);
    float above = p.y - uH;
    // stars: up to three layers, each with its own parallax
    float layers = 2. + step(.5, uQ);
    float edge = uA.y * (.5 - uH);
    float starMask = uA.x * smoothstep(.0, .06, above) * smoothstep(edge, edge + .14, above);
    if (starMask > .001) {
      for (int i = 0; i < 3; i++) {
        if (float(i) >= layers) break;
        float fi = float(i), sc = 55. + fi * 62.;
        vec2 q = (p + uPtr * .003 * (fi + 1.) + vec2(uScroll * .02 * (fi + 1.), 0.)) * sc;
        vec2 cell = floor(q), f = fract(q);
        float h = hash12(cell + fi * 31.7);
        if (h > .86 - fi * .04) {
          vec2 o = hash22(cell + 7.1) * .7 + .15;
          float d = length(f - o);
          float size = .05 + .1 * hash12(cell + 3.3) / (fi + 1.);
          float tw = .55 + .45 * sin(uTime * (.6 + 2.4 * h) + h * 60.);
          col += vec3(.88, .92, 1.) * smoothstep(size, 0., d) * tw * starMask * (1.15 - fi * .3);
        }
      }
      // a rare shooting star in deep night
      float per = 9., k = floor(uTime / per), lt = mod(uTime, per);
      if (uA.x > .85 && hash12(vec2(k, 4.2)) > .55 && lt < 1.1) {
        vec2 s0 = vec2((hash12(vec2(k, 1.)) - .2) * halfW, .3 + .12 * hash12(vec2(k, 2.)));
        vec2 dir = normalize(vec2(-.9, -.35));
        vec2 hd = s0 + dir * lt * .55;
        vec2 rel = p - hd; float along = dot(rel, -dir), across = abs(dot(rel, vec2(-dir.y, dir.x)));
        float trail = smoothstep(.0012, .0, across) * smoothstep(.16, 0., along) * step(0., along);
        col += vec3(.9, .94, 1.) * trail * sin(3.14159 * lt / 1.1) * .9;
      }
    }
    // moon
    if (uMoon.z > .001) {
      vec2 mp = vec2(uMoon.x * halfW, uH + uMoon.y) + uPtr * .003;
      float md = length(p - mp);
      float disc = smoothstep(.024, .0215, md) * (1. - .55 * smoothstep(.024, .016, length(p - mp - vec2(.009, .004))));
      col += vec3(.9, .92, .98) * (disc * .85 + exp(-md * 26.) * .12) * uMoon.z;
    }
    // clouds, lit from the sun's side
    float cover = uA.w, cloudVeil = 0.;
    float band = smoothstep(.02, .1, above) * smoothstep(.46, .16, above);
    if (band * cover > .001) {
      float oct = 3. + 2. * uQ;
      vec2 cp = vec2(p.x * 1.15 + uTime * .005 + uScroll * .18 + uPtr.x * .006, above * 5.2);
      float n = fbm(cp * 2.2, oct);
      vec2 toSun = normalize(vec2(sun.x - p.x, (sun.y - p.y) * 5.2) + 1e-4);
      float n2 = fbm((cp + toSun * .05) * 2.2, oct);
      float dens = smoothstep(.62 - .22 * cover, .9, n) * band * cover;
      float lit = clamp((n - n2) * 5. + .45, 0., 1.);
      float side = mix(.3, 1., exp(-abs(p.x - sun.x) * 1.1)) * sunVis;
      vec3 cc = mix(uCShade, uCLit, clamp(lit * side + .12, 0., 1.));
      col = mix(col, cc, dens * .82);
      cloudVeil = dens;
    }
    // sun disc, flattened near the horizon, crisp edge and a hotter core
    if (sunUp > -uSun.z) {
      vec2 q = (p - sun) / uSun.z; q.y /= mix(.84, 1., smoothstep(.0, .09, sunUp));
      float lq = length(q), disc = smoothstep(1., .9, lq);
      vec3 core = mix(sunCore, vec3(1., .99, .96), smoothstep(.8, .0, lq) * .6);
      col = mix(col, core, disc * (1. - cloudVeil * .45));
      col += uGlow * exp(-length(p - sun) / (uSun.z * 1.7)) * .32 * smoothstep(-.02, .03, sunUp);   // a warm bloom so a pale morning disc still reads
    }
    // silhouettes: far and near banks at the edges, open water in the middle
    for (int L = 0; L < 2; L++) {
      float fl = float(L);
      float xn = (p.x + uPtr.x * .004 * (fl + 1.) + uScroll * .025 * (fl + 1.)) / halfW;
      float m = smoothstep(.66 + fl * .1, .98, abs(xn));
      float hill = (.028 + fl * .018) * min(1., halfW / .8) * m * (.55 + .9 * fbm(vec2(xn * (2.4 + fl) + fl * 11., fl), 3.));   // lower on narrow screens
      if (p.y < uH + hill) {
        vec3 tint = L == 0 ? mix(uHor, uZen, .55) * .62 : mix(uZen, vec3(0.), .55);
        col = mix(tint, col, .12 * (1. - fl));
      }
    }
    // mist near the horizon
    col = mix(col, mix(uHor, vec3(.62, .66, .8), .25), uA.z * exp(-above * 9.) * .55);
  } else {
    // ---- water: the sky mirrored, broken by ripples
    float depth = (uH - p.y) / (uH + .5);
    float w = (noise(vec2(p.x * 38., (uH - p.y) * 140. - uTime * 1.3)) - .5) * (.004 + depth * .03);
    vec2 rp = vec2(p.x + w, uH + (uH - p.y) * 1.15);
    col = mix(skyBase(rp, sun, sunVis), uWater, .24 + depth * .42);
    // broken sun column; long glints when the sun is low
    float sunOn = smoothstep(-.04, .03, sunUp);
    float width = .02 + .07 * (1. - smoothstep(.0, .22, sunUp));
    float stripe = smoothstep(.36, .8, noise(vec2(p.x * 22., (uH - p.y) * 95. - uTime * 1.6)));
    float column = exp(-pow(abs(p.x + w * 2. - sun.x) / width, 1.6)) * stripe * exp(-depth * 2.2);
    col += sunCore * column * sunOn * .95;
    // moon column
    if (uMoon.z > .001) {
      float mx = uMoon.x * halfW;
      float mc = exp(-pow(abs(p.x + w * 2. - mx) / .016, 1.5)) * smoothstep(.5, .9, noise(vec2(p.x * 30., (uH - p.y) * 120. - uTime))) * exp(-depth * 3.);
      col += vec3(.75, .8, .92) * mc * uMoon.z * .6;
    }
    // silhouettes reflected, faint
    float xr = p.x / halfW;
    col *= 1. - .35 * smoothstep(.72, .98, abs(xr)) * smoothstep(.12, 0., uH - p.y);
    col = mix(col, mix(uHor, vec3(.62, .66, .8), .25), uA.z * exp(-(uH - p.y) * 14.) * .35);
  }

  // the glowing horizon line drawn over both
  float px = 1. / uRes.y;
  float d = abs(p.y - lineY);
  float lg = uB.z;
  col += uLine * (smoothstep(px * 1.6, 0., d) * .9 + exp(-d * d / (.0045 * .0045)) * .35 + exp(-d / .028) * .12) * lg * env;

  // highlight shoulder above .8
  vec3 over = max(col - .8, 0.);
  col = min(col, .8) + .2 * (1. - exp(-over / .2));
  // fine dithering against banding
  col += (hash12(fc + fract(uTime) * 61.) - .5) / 255.;
  gl_FragColor = vec4(col, 1.);
}`;function ce(a,f,{weak:h,onTone:j,onLost:J}){const i=new a.WebGLRenderer({canvas:f,antialias:!1,alpha:!1,powerPreference:"high-performance"});i.outputColorSpace=a.LinearSRGBColorSpace;const $=h?w.maxDprWeak:w.maxDprDesktop;let r=Math.min(window.devicePixelRatio||1,$),p=h?0:1;const n=()=>new a.Vector3,o={uRes:{value:new a.Vector2(1,1)},uTime:{value:0},uH:{value:A.desktop},uQ:{value:p},uPhase:{value:0},uScroll:{value:0},uSun:{value:n()},uMoon:{value:n()},uZen:{value:n()},uHor:{value:n()},uGlow:{value:n()},uWater:{value:n()},uCLit:{value:n()},uCShade:{value:n()},uLine:{value:n()},uA:{value:new a.Vector4},uB:{value:new a.Vector4},uPtr:{value:new a.Vector2}},C=new a.PlaneGeometry(2,2),V=new a.ShaderMaterial({vertexShader:ue,fragmentShader:ie,uniforms:o,depthTest:!1,depthWrite:!1}),m=new a.Scene,y=new a.Camera;m.add(new a.Mesh(C,V));let G=0,R=0;const g=(e=!1)=>{const s=f.clientWidth,t=f.clientHeight;!e&&s===G&&Math.abs(t-R)<120&&h||(G=s,R=t,i.setPixelRatio(r),i.setSize(s,t,!1),o.uRes.value.set(Math.round(s*r),Math.round(t*r)),o.uH.value=s/Math.max(1,t)<.9?A.phone:A.desktop)};g(!0);const U=new ResizeObserver(()=>g());U.observe(f);let B=0,v=0;const l={x:0,y:0,tx:0,ty:0},F=e=>{l.tx=e.clientX/window.innerWidth*2-1,l.ty=-(e.clientY/window.innerHeight*2-1)};!h&&matchMedia("(pointer: fine)").matches&&window.addEventListener("pointermove",F,{passive:!0});const c=(e,s)=>e.value.set(s[0],s[1],s[2]);let O="",Z=0;const b=(e,s)=>{const t=se(e),u=P(le,e),N=P(ne,e),q=e<x[0].p||e>x[x.length-1].p?{x:0,y:0,a:0}:P(x,e);c(o.uZen,t.zenith),c(o.uHor,t.horizon),c(o.uGlow,t.glow),c(o.uWater,t.water),c(o.uCLit,t.cloudLit),c(o.uCShade,t.cloudShade),c(o.uLine,t.line),o.uSun.value.set(N.x,N.y,ae),o.uMoon.value.set(q.x,q.y,q.a),o.uA.value.set(u.stars,u.starEdge,u.mist,u.cloud*(p?1:.8)),o.uB.value.set(u.pulseAmp,0,u.lineGlow,u.rise),Z+=u.pulseRate*s*.5,o.uPhase.value=Z,o.uScroll.value=e;const ee=t.zenith.map((oe,te)=>oe*.6+t.horizon[te]*.4),_=W(ee),Q=Y(_,W(K(T)))>Y(_,W(K(X))),L=Q?T:X;L!==O&&(O=L,j(L,Q))};let S=0,z=!1,H=0,E=performance.now(),d=0,M=0;const D=e=>{S=requestAnimationFrame(D);const s=Math.min(.1,(e-(H||e))/1e3);if(H=e,v+=(B-v)*.35,l.x+=(l.tx-l.x)*.05,l.y+=(l.ty-l.y)*.05,o.uPtr.value.set(l.x,l.y),o.uTime.value=(e-E)/1e3,b(v,s),i.render(m,y),s>0&&(d++,M+=s*1e3),d>=w.sampleFrames){const t=M/d;d=0,M=0,t>w.slowFrameMs&&(p>0?(p=0,o.uQ.value=0):r>.75&&(r=Math.max(.75,r-.25),g(!0)))}},k=e=>{e!==z&&(z=e,e?(H=0,S=requestAnimationFrame(D)):cancelAnimationFrame(S))},I=e=>{e.preventDefault(),k(!1),J()};return f.addEventListener("webglcontextlost",I),b(0,0),i.render(m,y),{setProgress:e=>{B=e,z||(v=e,b(e,0),i.render(m,y))},run:k,stats:()=>({dpr:r,quality:p}),dispose(){k(!1),U.disconnect(),window.removeEventListener("pointermove",F),f.removeEventListener("webglcontextlost",I),C.dispose(),V.dispose(),i.dispose()}}}export{ce as mountSky};
