// The shaders of a living picture. The looks are the approved demo's (design/mockups/living-beats):
// its mist, flames, sparks, water, candlelight and figure, taken apart so that each effect is drawn
// with the image it belongs to. Every numbered constant below is one Bob approved there.
import type { SceneImage } from "./scene.ts";

export const VERTEX = `attribute vec2 a;varying vec2 uv;
void main(){uv=vec2(a.x,-a.y)*.5+.5;gl_Position=vec4(a,0.,1.);}`;

/** Noise and places. `uv` is the point of the frame, from its top left corner. */
const COMMON = `precision highp float;
varying vec2 uv;
uniform sampler2D N;
uniform vec2 fit;
uniform float asp,t,S;
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return texture2D(N,(i+f+.5)/256.).r;}
float fbm(vec2 p){return n(p)*.52+n(p*2.03+17.3)*.26+n(p*4.1+5.1)*.14+n(p*8.3+9.7)*.08;}
float h1(float x){return texture2D(N,vec2(floor(x)+.5,37.5)/256.).r;}
// Its soft edge lies outside, so the first and last rows of a painting keep their colour.
float box(vec2 p){vec2 a=smoothstep(vec2(-.001),vec2(0.),p)*smoothstep(vec2(-.001),vec2(0.),1.-p);return a.x*a.y;}
// The point of the painting at this point of the frame, for an image that moves as one piece.
vec2 whole(vec3 q){return (uv-.5-q.xy)/q.z*fit+.5;}
// The same for the ground, whose rows each have their own place (ground.ts, toPainting).
vec2 rows(float top,vec3 f,vec3 r){
 float T=(top-.5)/fit.y,h=(1.-top)/fit.y,c=T*f.z+f.y+.5-uv.y;vec3 q=f;
 if(c<0.){float z=r.z-f.z,a=h*z,b=T*z+h*f.z+r.y-f.y;q=mix(f,r,min(1.5,-2.*c/(b+sqrt(max(0.,b*b-4.*a*c)))));}
 return whole(q);}
uniform vec3 P,Q;uniform float top;
`;

/** Where the thing being drawn is: `P` alone, or `P` far to `Q` near for the ground. */
const placed = (ground: boolean): string => (ground ? "rows(top,P,Q)" : "whole(P)");

const FLAME = `
// Painted flames: the paint climbs, sways and tears, more the higher it is above the logs.
vec3 flame(sampler2D T,vec2 q,vec2 o,vec2 k,float base,float amt){
 float up=smoothstep(base,base-.55,q.y),amp=amt*smoothstep(base+.02,base-.3,q.y);vec3 c=vec3(0.);
 for(int i=0;i<2;i++){float T0=t*.95+float(i)*.5,ph=fract(T0),id=floor(T0)*7.3+float(i)*3.1;vec2 d;
  d.x=(n(vec2(q.x*4.5+id,q.y*4.+t*2.6))-.5)*(.07+.1*up)+(n(vec2(id,q.y*1.8+t*1.5))-.5)*.13*up;
  d.y=ph*.2-.07+(n(vec2(q.x*7.+id,t*2.3+q.y*.8))-.5)*.13;
  vec2 s=clamp(q+d*amp,vec2(.01),vec2(.99));c+=PAINT*(1.-abs(2.*ph-1.));}
 return c*(.62+.75*c);}
`;

/** How many fires can light one picture. */
export const GLOWS_MAX = 4;

const glowUniforms = (count: number): string =>
  count === 0
    ? ""
    : `uniform vec4 ga[${count}];uniform vec3 gp[${count}];uniform vec2 gk[${count}];\n`;

/** The light of each fire on the paint of an image. `gk` is its size, and 1 for a placed one. */
const glowLight = (role: SceneImage["role"], count: number): string => {
  if (count === 0) return "";
  const back = "lit=raw*wm*F*G*1.1*exp(-length(d*vec2(1.,1.3))*2.6);";
  const pool = `vec2 gd=(p-ga[i].xy)*vec2(asp,2.6)/z;float fl=1./(1.+dot(gd,gd)*5.);
  float wob=.85+.3*n(vec2(atan(gd.y,gd.x)*2.,t*2.4));vec3 onGround=raw*wm*F*G*3.1*fl*wob+wm*.018*F*fl*G*c.a;`;
  const standing = `${pool}
  float dir=sign(ga[i].x-q.x);float rim=clamp(c.a-texture2D(A,p+vec2(dir*.03,0.)).a,0.,1.);
  float tl=exp(-abs(q.y-ga[i].y+.14)/z*1.5)*min(1.,exp(1.-length(d)));
  lit=raw*wm*F*G*(.75+1.5*rim)*tl*(.85+.3*n(vec2(p.y*5.,t*2.2)));lit=mix(lit,onGround,root);`;
  const light = role === "back" ? back : role === "ground" ? `${pool}lit=onGround;` : standing;
  return `for(int i=0;i<${count};i++){float F=ga[i].z,G=ga[i].w,z=gk[i].x;vec2 q=whole(gp[i]);
  vec2 d=(q-ga[i].xy)*vec2(asp,1.)/z;vec3 lit=vec3(0.);
  if(gk[i].y>.5){${light}col+=lit;}
  else{float r=length(d);float w=clamp((raw.r-raw.b)*4.,0.,1.)*exp(-r*1.3)*(1.-burning);
   float dl=F-1.+.35*(n(vec2(p.x*5.+t*.9,p.y*5.-t*1.3))-.5);col*=1.+dl*w*1.5*G;
   col+=raw*vec3(1.,.5,.2)*w*.35*G*F;col+=vec3(1.,.42,.12)*exp(-r*7.)*.1*F*G*c.a;}}
 `;
};

/** One effect that changes the paint, with its uniforms named by its place in the list. */
type Part = { readonly uniforms: string; readonly before: string; readonly after: string };

const paintPart = (
  effect: { readonly kind: string; readonly mask: boolean; readonly place: boolean },
  k: number,
): Part => {
  const mask = effect.mask ? `texture2D(M${k},p).r*box(p)` : "1.";
  const maskUniform = effect.mask ? `uniform sampler2D M${k};` : "";
  switch (effect.kind) {
    case "mouth":
      // `R` is its middle and its size, in heights of the painting. `G` is which of how many mouths,
      // half a point of the strip, and the chin, below which nothing of it shows.
      return {
        uniforms: `uniform sampler2D M${k};uniform vec4 R${k},G${k};uniform float U${k};`,
        before: `{vec2 d=(p-R${k}.xy)*vec2(asp,1.);float cs=cos(U${k}),sn=sin(U${k});
  vec2 q=vec2(cs*d.x+sn*d.y,cs*d.y-sn*d.x)/R${k}.zw+.5;
  vec4 m=texture2D(M${k},vec2((G${k}.x+clamp(q.x,G${k}.z,1.-G${k}.z))/G${k}.y,clamp(q.y,0.,1.)))*box(q)*step(p.y,G${k}.w);
  raw=m.rgb+raw*(1.-m.a);c.a=m.a+c.a*(1.-m.a);}
 `,
        after: "",
      };
    case "water":
      // `B` is where the masked water starts and how deep it lies. Both the point and the place it
      // is read from must be water, so nothing smears along a shore.
      return {
        uniforms: `${maskUniform}uniform vec2 B${k};uniform float T${k},S${k};`,
        before: `{float t=T${k},S=S${k},m=${mask};float dd=clamp((p.y-B${k}.x)/B${k}.y,0.,1.);float z=1./(dd+.09);
  vec2 W=vec2((p.x-.5)*z*5.,z*5.);
  float a=n(vec2(W.x*1.1+t*.25,W.y*2.6+t*1.1)),b=n(vec2(W.x*2.3-t*.35,W.y*5.2+t*1.7+9.)),e=n(vec2(W.x*.45,W.y*1.1+t*.55+40.));
  float wv=(a-.5)+(b-.5)*.6+(e-.5)*.9;float amp=S*smoothstep(0.,.12,dd);
  vec2 of=vec2(wv*(.004+.013*dd),(b-.5)*.012*dd+(e-.5)*.007*dd)*amp;vec2 s=p+of*m;s=mix(p,s,texture2D(M${k},s).r);
  vec3 w=texture2D(A,s).rgb;float slope=(a-n(vec2(W.x*1.1+t*.25,W.y*2.6+t*1.1+.35)))*1.1+(b-n(vec2(W.x*2.3-t*.35,W.y*5.2+t*1.7+9.35)))*.7;
  float lum=dot(raw,vec3(.33));w*=1.+slope*.55*amp*m;float gx=exp(-pow((p.x-.45)/.32,2.));
  float gt=smoothstep(.66,.9,n(vec2(W.x*3.1+t*.5,W.y*7.+t*1.9)))*smoothstep(.5,.75,e);
  w+=vec3(.62,.68,.74)*gt*gx*(.12+lum)*.62*S*m*smoothstep(0.,.05,dd);raw=mix(raw,w,step(.004,m));}
 `,
        after: "",
      };
    case "fire":
      return {
        uniforms: `${maskUniform}uniform vec4 R${k};uniform float T${k},S${k},L${k};`,
        before: `{vec2 k=R${k}.zw,q=(p-R${k}.xy)/k;if(box(q)>0.){
  float m=${mask};m*=smoothstep(0.,.12,q.x)*smoothstep(1.,.9,q.x)*smoothstep(0.,.1,q.y)*smoothstep(1.,.86,q.y)*min(1.,S${k});
  vec3 f=flame${k}(A,q,R${k}.xy,k,.8,.62)*(.55+.55*L${k});raw=mix(raw,f,m);burning=max(burning,m);}}
 `,
        after: "",
      };
    case "light":
      return {
        uniforms: `${maskUniform}${effect.mask ? `uniform sampler2D H${k};` : ""}uniform vec4 R${k};uniform float S${k},L${k};`,
        before: "",
        after: effect.mask
          ? `{float L=L${k},on=min(1.,S${k});vec2 q=(p-R${k}.xy)/R${k}.zw;float inside=box(q),m=${mask}*inside;
  float hot=n(vec2(p.x*40.+t*.35,p.y*24.-t*.9));vec3 lit=col*L*(1.+.24*(hot-.5)+.3*(L-1.));col=mix(col,lit,m*on);
  float halo=texture2D(H${k},p).r*(1.-m);col+=(raw*vec3(1.9,1.1,.4)*.5+vec3(.045,.024,.006)*c.a)*halo*L*S${k};}
 `
          : `{float L=L${k},on=min(1.,S${k});float r=length((p-R${k}.xy-R${k}.zw*.5)/(R${k}.zw*.5));float core=exp(-r*r*1.6);
  col=mix(col,col*(.35+.7*L),core*on);col+=(raw*vec3(.75,.42,.12)+vec3(.05,.026,.006)*c.a)*exp(-r*.8)*L*L*S${k}*(1.-.6*core);}
 `,
      };
    case "figure":
      // `w` runs in halves of the window's width, up from the sill.
      return {
        uniforms: `${maskUniform}uniform vec4 R${k};uniform vec4 G${k};uniform float S${k},L${k},U${k};`,
        before: "",
        after: `{float on=min(1.,S${k}),hw=R${k}.z*.5;vec2 w=vec2((p.x-R${k}.x-hw)/hw,(R${k}.y+R${k}.w-p.y)/(hw*asp));
  float m=${mask}*box((p-R${k}.xy)/R${k}.zw);vec2 f=(w-vec2(G${k}.x,-.1))/G${k}.y;
  float s=(1.-smoothstep(-G${k}.z,G${k}.z,hood(f,U${k})))*on;float near=exp(-G${k}.x*G${k}.x*1.6);
  float r=length(max(abs(w-vec2(0.,1.))-vec2(1.,1.),0.));
  col*=1.-.4*on*near*exp(-r*1.1)*exp(-pow(w.x-G${k}.x*1.5,2.)*.6)*(1.-m);col*=1.-.3*on*near*m;
  col=mix(col,min(raw,vec3(.62,.44,.2)*c.a)*vec3(.2,.12,.09)*(.7+.5*L${k}),s*.95*m);}
 `,
      };
  }
  return { uniforms: "", before: "", after: "" };
};

const HOOD = `
float hood(vec2 w,float turn){
 w.x-=.05*turn*smoothstep(1.2,2.,w.y);float body=.45-.07*smoothstep(.1,1.,w.y)-.27*smoothstep(1.02,1.42,w.y);
 float cl=max(abs(w.x)-body,w.y-1.45);vec2 h=(w-vec2(0.,1.62))/vec2(.215,.27);float hd=(length(h)-1.)*.24;
 vec2 pk=(w-vec2(-.07*turn,1.85))/vec2(.1,.14);hd=min(hd,(length(pk)-1.)*.1);
 float k=.07,x=clamp(.5+.5*(cl-hd)/k,0.,1.);return mix(cl,hd,x)-k*x*(1.-x);}
`;

export type ImageShader = {
  readonly role: SceneImage["role"];
  readonly glows: number;
  readonly paint: readonly {
    readonly kind: string;
    readonly mask: boolean;
    readonly place: boolean;
  }[];
};

/** An image of the picture, with every effect that changes its paint, and the light of each fire. */
export function imageShader({ role, glows, paint }: ImageShader): string {
  const parts = paint.map(paintPart);
  const flames = paint
    .map((effect, k) =>
      effect.kind !== "fire"
        ? ""
        : FLAME.replace("vec3 flame(", `vec3 flame${k}(`)
            .replace("float up=", `float t=T${k};float up=`)
            .replace(
              "PAINT",
              // Never the paint of somebody who stands in front of the fire.
              effect.mask
                ? `mix(texture2D(T,o+q*k).rgb,texture2D(T,o+s*k).rgb,texture2D(M${k},o+s*k).r)`
                : "texture2D(T,o+s*k).rgb",
            ),
    )
    .join("");
  return `${COMMON}uniform sampler2D A;uniform float amb,foot;const vec3 wm=vec3(1.,.56,.25);
${glowUniforms(glows)}${parts.map((part) => part.uniforms).join("\n")}
${flames}${paint.some((effect) => effect.kind === "figure") ? HOOD : ""}
void main(){vec2 p=${placed(role === "ground")};vec4 c=texture2D(A,p)*box(p);vec3 raw=c.rgb;float burning=0.;
 ${parts.map((part) => part.before).join("")}
 float root=${role === "standing" ? "smoothstep(foot-.055,foot+.01,p.y)" : "0."};
 vec3 col=raw*amb;${role === "standing" ? "col*=mix(1.-(1.-amb)*.45,1.,root);" : ""}
 ${glowLight(role, glows)}${parts.map((part) => part.after).join("")}
 gl_FragColor=vec4(min(col,vec3(c.a)),c.a);}`;
}

/** Drifting mist, folded back on itself so that it curls and does not slide. */
export const mistShader = (ground: boolean, mask: boolean, glows: number): string => `${COMMON}
uniform vec4 R;uniform vec4 edge;uniform vec3 mc;uniform float near,seed,amb;${mask ? "uniform sampler2D M;" : ""}
${glowUniforms(glows)}const vec3 wm=vec3(1.,.56,.25);
float mist(vec2 p,float sp,float sd){vec2 q=p*vec2(1.,2.3);q.x-=t*sp;
 vec2 w=vec2(fbm(q*.9+sd+t*.03),fbm(q*.9+sd+31.+t*.024));float a=fbm(q*1.25+w*2.1+sd);
 float b=fbm(q*.55-vec2(t*sp*.45,0.)+sd*2.);return smoothstep(.3,.78,a)*smoothstep(.25,.65,b);}
void main(){vec2 p=${placed(ground)};vec2 q=(p-R.xy)/R.zw;
 vec2 a=mix(vec2(1.),smoothstep(vec2(0.),vec2(.38,mix(.36,.95,near)),q),edge.xy)*mix(vec2(1.),smoothstep(vec2(0.),vec2(.38),1.-q),edge.zw);
 float k=a.x*a.y*step(0.,q.x)*step(q.x,1.)*step(0.,q.y)*step(q.y,1.);if(k<=0.){gl_FragColor=vec4(0.);return;}
 k*=mist(p*mix(vec2(3.),vec2(1.9,2.6),near)+seed*.5,mix(.045,.17,near),seed);
 k*=mix(.7,.5,near)*(.86+.28*n(p*vec2(620.,350.)))*S;${mask ? "k*=texture2D(M,p).r*box(p);" : ""}
 vec3 col=mc*amb*mix(1.,.8,near);
 ${
   glows === 0
     ? ""
     : `for(int i=0;i<${glows};i++){vec2 d=(whole(gp[i])-ga[i].xy+vec2(0.,.18*(1.-near)*gk[i].x))*vec2(asp,1.)/gk[i].x;
  col+=wm*ga[i].z*ga[i].w*mix(.55,.3,near)*exp(-length(d)*mix(2.7,3.2,near));}`
 }
 k=clamp(k,0.,.85);gl_FragColor=vec4(min(col,vec3(1.))*k,k);}`;

/** Smoke over a fire, and the dark ash a placed one stands on. */
export const smokeShader = (ground: boolean): string => `${COMMON}
uniform vec3 from;uniform float L,ash;uniform vec4 R;uniform float foot;
float fold(vec2 p,float sd){vec2 q=p*vec2(1.,2.3);vec2 w=vec2(fbm(q*.9+sd+t*.03),fbm(q*.9+sd+31.+t*.024));
 float a=fbm(q*1.25+w*2.1+sd);float b=fbm(q*.55+sd*2.);return smoothstep(.3,.78,a)*smoothstep(.25,.65,b);}
void main(){vec2 p=${placed(ground)};vec2 d=(p-from.xy)*vec2(asp,1.)/from.z;
 float sm=fold(vec2(d.x*4.+sin(d.y*7.+t*.5)*.25,d.y*3.+t*.55),41.)*exp(-pow((d.x-.02*sin(t*.4))/(.05+.22*max(-d.y,0.)),2.));
 sm*=smoothstep(-.1,-.35,d.y)*smoothstep(-1.,-.4,d.y);sm=clamp(sm*.55*S,0.,.6);
 vec3 col=(vec3(.2,.15,.12)+vec3(1.,.56,.25)*.12*L)*sm;
 vec2 e=((p-R.xy)/R.zw-vec2(.5,(foot-R.y)/R.w+.02))/vec2(.42,.13);float dark=.75*min(1.,S)*exp(-dot(e,e)*1.6)*ash;
 gl_FragColor=vec4(col*(1.-dark),1.-(1.-sm)*(1.-dark));}`;

/** A fire cut from another painting, on black. It is laid on as light. */
export const flamesShader = (ground: boolean, mask: boolean): string => `${COMMON}
uniform sampler2D D;uniform vec4 R;uniform float foot,L,size;${mask ? "uniform sampler2D M;" : ""}
${FLAME.replace("PAINT", "texture2D(T,o+s*k).rgb")}
void main(){vec2 p=${placed(ground)};vec2 q=(p-R.xy)/R.zw;float base=(foot-R.y)/R.w-.04,on=min(1.,S);
 vec3 c=vec3(0.);if(box(q)>0.)c=flame(D,q,vec2(0.),vec2(1.),base,1.)*box(q)*(.72+.3*L)*on;
 vec2 g=(p-vec2(R.x+R.z*.5,foot-.12*size))*vec2(asp,1.2)/size;c=1.-(1.-min(c,1.))*(1.-min(vec3(1.,.56,.25)*exp(-length(g)*7.)*.1*L*S,1.));
 ${mask ? "c*=texture2D(M,p).r*box(p);" : ""}gl_FragColor=vec4(c,0.);}`;

/** Sparks that rise from the bottom of their place and fade. */
export const sparksShader = (ground: boolean): string => `${COMMON}
uniform vec4 R;
void main(){vec2 p=${placed(ground)};vec2 b=vec2(R.x+R.z*.5,R.y+R.w);float wide=R.z/.33;vec3 c=vec3(0.);
 for(int i=0;i<16;i++){float f=float(i),r=t*(.16+.16*h1(f*3.+1.))+h1(f*5.+2.),l=fract(r),k=floor(r);float a=h1(f*11.+k*3.);
  vec2 s=b+vec2(((a-.5)*.07+(n(vec2(f*9.+k,l*4.+t*.3))-.5)*.26*l)*wide,-l*R.w*(.55+.6*h1(f+k*7.)));
  vec2 d=(p-s)*vec2(asp,1.);d.y*=.6;float g=exp(-dot(d,d)*260000.)+.13*exp(-dot(d,d)*22000.);
  c+=mix(vec3(1.,.72,.3),vec3(.95,.25,.05),l)*g*(1.-l)*smoothstep(0.,.08,l)*(.5+.5*n(vec2(t*9.,f*7.)));}
 gl_FragColor=vec4(c*S*1.5,0.);}`;

/**
 * One frame of a sheet of pictures, turned and laid on the painting: a bat. `R` is the point it is
 * at and its size, `C` its frame's place in the sheet, `at` the point of the frame that sits there.
 */
export const spriteShader = (ground: boolean): string => `${COMMON}
uniform sampler2D D;uniform vec4 R,C;uniform vec2 at;uniform float turn;
void main(){vec2 p=${placed(ground)};vec2 d=(p-R.xy)*vec2(asp,1.);float c=cos(turn),s=sin(turn);
 d=vec2(c*d.x+s*d.y,c*d.y-s*d.x)/R.zw+at;vec4 b=texture2D(D,C.xy+clamp(d,0.,1.)*C.zw)*box(d);gl_FragColor=b*min(1.,S);}`;

/** Soft elliptical ground contact shadow beneath a composited foe (#1410). */
export const foeShadowShader = (ground: boolean): string => `${COMMON}
uniform vec4 R;uniform float blur;
void main(){vec2 p=${placed(ground)};vec2 d=(p-R.xy)/max(R.zw*.5,vec2(1e-4));
 float r=dot(d,d);float fall=mix(4.2,1.1,clamp(blur,0.,1.));
 float a=clamp(exp(-r*fall)*smoothstep(1.6,.2,r)*S,0.,1.);gl_FragColor=vec4(0.,0.,0.,a);}`;

/** Transparent painted foe anchored bottom-center at R.xy with size R.zw, tinted and lit by scene (#1410). */
export const foeShader = (ground: boolean, glows: number): string => `${COMMON}
uniform sampler2D D;uniform vec4 R;uniform vec4 tint;uniform vec2 grade;uniform float amb;
${glowUniforms(glows)}const vec3 wm=vec3(1.,.56,.25);
void main(){vec2 p=${placed(ground)};vec2 q=vec2((p.x-R.x)/max(R.z,1e-4)+.5,1.-(R.y-p.y)/max(R.w,1e-4));
 float inBox=box(q);if(inBox<=0.){gl_FragColor=vec4(0.);return;}
 vec4 c=texture2D(D,clamp(q,0.,1.));if(c.a<=.002){gl_FragColor=vec4(0.);return;}
 vec3 rgb=c.rgb/max(c.a,1e-4);
 rgb=(rgb-.5)*grade.y+.5;rgb=clamp(rgb*grade.x,0.,1.);
 rgb=mix(rgb,rgb*tint.rgb,clamp(tint.a,0.,1.));
 rgb*=amb;
 ${
   glows === 0
     ? ""
     : `for(int i=0;i<${glows};i++){vec2 d=(whole(gp[i])-ga[i].xy)*vec2(asp,1.)/gk[i].x;
  rgb+=wm*ga[i].z*ga[i].w*.45*exp(-length(d)*2.4);}`
 }
 gl_FragColor=vec4(clamp(rgb,0.,1.)*c.a,c.a);}`;

/** Procedural foe-owned visual effect (0=glow, 1=aura, 2=smoke, 3=sparks) inside box R (#1410). */
export const foeEffectShader = (ground: boolean): string => `${COMMON}
uniform vec4 R;uniform vec3 col;uniform float kind;
void main(){vec2 p=${placed(ground)};vec2 q=(p-R.xy)/max(R.zw,vec2(1e-4));
 if(box(q)<=0.){gl_FragColor=vec4(0.);return;}
 vec2 c=q-.5;float pulse=.82+.18*sin(t*2.6);
 if(kind<.5){float g=exp(-dot(c,c)*10.)*pulse*S;gl_FragColor=vec4(col*g,0.);return;}
 if(kind<1.5){float r=length(c);float w=fbm(q*3.5+vec2(0.,-t*.35));
  float a=smoothstep(.52,.18,r)*smoothstep(.15,.75,w)*.55*pulse*S;gl_FragColor=vec4(col*a,a);return;}
 if(kind<2.5){float w=fbm(vec2(q.x*3.+sin(q.y*5.+t*.5)*.2,q.y*3.5+t*.45));
  float a=smoothstep(.35,.78,w)*smoothstep(0.,.25,q.y)*smoothstep(1.,.2,q.y)*smoothstep(.5,.15,abs(c.x))*.55*S;
  gl_FragColor=vec4(col*a,a);return;}
 vec3 acc=vec3(0.);
 for(int i=0;i<8;i++){float f=float(i),r=fract(t*(.22+.14*h1(f*3.+1.))+h1(f*7.+2.));
  vec2 sp=vec2(.5+(h1(f*11.+3.)-.5)*.7,1.-r);vec2 d=(q-sp)*vec2(1.,1.4);
  acc+=col*exp(-dot(d,d)*90.)*(1.-r)*smoothstep(0.,.1,r);}
 gl_FragColor=vec4(acc*S,0.);}`;
