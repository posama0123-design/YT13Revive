// 画面を描くためのGPUプログラム（GLSL）。
"use strict";
const Shaders = (() => {
  const N = Level.N, HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D; precision highp sampler2DArray;
const float H=${Level.H.toFixed(6)}; const int N=${N}; const float PI=3.14159265;
`;
  const NOISE = `
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.1;a*=.5;}return s;}
`;
  // 地図の中で光線を飛ばす。壁は天井まで、物は途中までの高さがある
  const TRACE = `
uniform sampler2D uGrid,uLight; uniform usampler2D uFaces; uniform float uK,uHT; uniform vec2 uAtlas;
struct Hit{float t;vec3 p;vec3 n;ivec2 c;int kind;int d;};
vec4 cell(ivec2 c){return texelFetch(uGrid,clamp(c,ivec2(0),ivec2(N-1)),0)*255.;}
float tall(vec4 g){return g.r>254.?H:g.r*.1;}
bool trace(vec3 o,vec3 d,float far,out Hit h){
  ivec2 c=ivec2(floor(o.xy)),st=ivec2(d.x<0.?-1:1,d.y<0.?-1:1); vec2 inv=1./max(abs(d.xy),vec2(1e-6)),f=o.xy-vec2(c);
  vec2 tn=vec2(d.x<0.?f.x:1.-f.x,d.y<0.?f.y:1.-f.y)*inv; float top=d.z>1e-6?(H-o.z)/d.z:1e9,hc=tall(cell(c));
  h.t=far;h.p=o+d*far;h.n=vec3(0,0,1);h.c=c;h.kind=-1;h.d=4;
  for(int i=0;i<200;i++){
    float te=min(tn.x,tn.y);
    if(d.z<-1e-6){float tf=max((hc-o.z)/d.z,0.);if(tf<=te){if(tf>far)return false;h.t=tf;h.p=o+d*tf;h.n=vec3(0,0,1);h.c=c;h.kind=0;h.d=4;return true;}}
    else if(top<=te){if(top>far)return false;h.t=top;h.p=o+d*top;h.n=vec3(0,0,-1);h.c=c;h.kind=1;h.d=5;return true;}
    if(te>far)return false;
    bool ax=tn.x<tn.y; ivec2 q=c+(ax?ivec2(st.x,0):ivec2(0,st.y)); float hq=tall(cell(q)),z=o.z+d.z*te;
    if(z<hq){h.t=te;h.p=o+d*te;h.n=ax?vec3(-st.x,0,0):vec3(0,-st.y,0);h.c=c;h.kind=2;h.d=ax?(st.x>0?0:2):(st.y>0?1:3);return true;}
    c=q;hc=hq;if(ax)tn.x+=inv.x;else tn.y+=inv.y;
  }
  return false;
}
/** 当たった場所が、光の地図のどこにあるか */
vec2 lmOf(Hit h){
  if(h.kind==0)return h.p.xy*uK; if(h.kind==1)return h.p.xy*uK+vec2(float(N)*uK,0.);
  float along=(h.d==0||h.d==2)?h.p.y-float(h.c.y):h.p.x-float(h.c.x);
  return vec2(texelFetch(uFaces,ivec2(h.c.x*4+h.d,h.c.y),0).xy)+vec2(clamp(along,0.,1.)*uK+.5,clamp(h.p.z/H,0.,1.)*(uHT-1.)+.5);
}
vec4 lm(vec2 t){return textureLod(uLight,t/uAtlas,0.);}
vec3 albedo(Hit h){
  vec4 g=cell(h.c); bool office=g.g>.5;
  if(h.kind==1)return office?vec3(.72,.72,.70):vec3(.70,.65,.44);
  if(h.kind==0)return g.r>.5?(g.a>1.5?vec3(.42,.30,.17):vec3(.36)):office?vec3(.075,.062,.05):vec3(.46,.38,.135);
  ivec2 q=h.c+ivec2(h.d==0?1:h.d==2?-1:0,h.d==1?1:h.d==3?-1:0); vec4 w=cell(q);
  if(w.r<254.)return w.a>1.5?vec3(.42,.30,.17):vec3(.36,.37,.36);
  return office?vec3(.70,.70,.68):vec3(.74,.64,.175);
}
const vec3 TINT=vec3(1.,.86,.30),GLOW=vec3(1.,.965,.84);
`;
  const QUAD = HEAD + `out vec2 uv;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);uv=p*.5+.5;gl_Position=vec4(p,0,1);}`;

  // ---- 光の計算: 床・天井・壁の1点ずつから、いろいろな向きに光線を飛ばして、届く光を平均する
  const BAKE = HEAD + NOISE + TRACE + `
uniform sampler2D uAcc,uWall; uniform float uMix; uniform int uIndex,uLoops; uniform float uFloorRows; out vec4 o;
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy); vec3 p,n; float half_=float(N)*uK;
  if(gl_FragCoord.y<uFloorRows){
    if(gl_FragCoord.x>=half_*2.){o=vec4(0);return;} bool up=gl_FragCoord.x<half_; vec2 q=vec2(gl_FragCoord.x-(up?0.:half_),gl_FragCoord.y)/uK; vec4 g=cell(ivec2(q)); if(g.r>254.){o=vec4(0);return;}
    p=vec3(q,up?tall(g)+.002:H-.002);n=vec3(0,0,up?1.:-1.);
  }else{
    vec4 w=texelFetch(uWall,ivec2(px.x,px.y-int(uFloorRows)),0); if(w.w<0.){o=vec4(0);return;} p=w.xyz; int d=int(mod(w.w,4.)); n=d==0?vec3(-1,0,0):d==1?vec3(0,-1,0):d==2?vec3(1,0,0):vec3(0,1,0); p+=n*.004;
  }
  vec3 tx=abs(n.z)>.5?vec3(1,0,0):vec3(0,0,1),ty=cross(n,tx); vec2 rot=h22(vec2(px)+.37); vec4 sum=vec4(0);
  for(int s=0;s<uLoops;s++){
    vec2 u=fract(rot+float(uIndex+s)*vec2(.7548776662,.5698402910)); float r=sqrt(u.x),a=u.y*2.*PI; vec3 d=normalize(tx*r*cos(a)+ty*r*sin(a)+n*sqrt(max(0.,1.-u.x)));
    Hit h; if(!trace(p,d,300.,h))continue;
    if(h.kind==1){float l=cell(h.c).b;if(l>.5&&l<1.5){sum.rgb+=GLOW*1.6;continue;}if(l>1.5&&l<2.5){sum.a+=1.6;continue;}}
    vec4 e=lm(lmOf(h));vec3 al=albedo(h);sum+=vec4(al*e.rgb,dot(al,vec3(.35,.55,.1))*e.a);
  }
  o=mix(texelFetch(uAcc,px,0),sum/float(uLoops),uMix);
}`;
  // 計算のざらつきをならし、壁のすぐ内側まで色を広げる
  const RESOLVE = HEAD + TRACE + `
uniform sampler2D uAcc,uWall; uniform float uFloorRows; out vec4 o;
float idOf(ivec2 p){
  if(p.x<0||p.y<0||p.x>=int(uAtlas.x)||p.y>=int(uAtlas.y))return -1.;
  if(float(p.y)<uFloorRows){float half_=float(N)*uK;float x=float(p.x)+.5;if(x>=2.*half_)return -1.;bool up=x<half_;vec4 g=cell(ivec2(vec2(x-(up?0.:half_),float(p.y)+.5)/uK));return g.r>254.?-1.:(up?1000.+g.r:3000.);}
  float w=texelFetch(uWall,ivec2(p.x,p.y-int(uFloorRows)),0).w;return w<0.?-1.:5000.+w;
}
void main(){
  ivec2 c=ivec2(gl_FragCoord.xy);float id=idOf(c);vec4 s=vec4(0);float w=0.;
  for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ivec2 q=c+ivec2(x,y);float k=idOf(q);if(k<0.||(id>=0.&&k!=id)||(id<0.&&(k>=5000.||float(c.y)>=uFloorRows)))continue;float g=exp(-float(x*x+y*y)*(id<0.?.3:.55));s+=texelFetch(uAcc,q,0)*g;w+=g;}
  o=w>0.?s/w:vec4(0);
}`;

  // ---- 素材: 壁紙・カーペット・天井パネル。r=色の濃淡 g=高さ ba=表面の傾き
  const PAINT = HEAD + `
uniform int uLayer; in vec2 uv; out vec4 o;
float hh(vec2 p,float w){p=mod(p,w);vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float v(vec2 p,float w){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hh(i,w),hh(i+vec2(1,0),w),f.x),mix(hh(i+vec2(0,1),w),hh(i+vec2(1,1),w),f.x),f.y);}
float fb(vec2 u,float w){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*v(u*w,w);w*=2.;a*=.5;u+=.137;}return s;}
vec2 wall(vec2 u){       // 細いたて線と、かすれた小さな矢羽の模様
  float s=u.x*16.,line=smoothstep(.10,.03,abs(fract(s)-.5))*.5+smoothstep(.05,.01,abs(fract(s+.36)-.5))*.35;
  vec2 q=vec2(fract(s)-.5,fract(u.y*20.+(mod(floor(s),2.))*.5)-.5);float arrow=smoothstep(.075,.03,abs(q.y+abs(q.x)*.9-.12))*step(abs(q.x),.36);
  float wear=fb(u+3.1,6.),paper=fb(u*vec2(1.,1.)+.7,64.),pat=(line*.55+arrow*.8)*smoothstep(.25,.6,wear);
  float seam=smoothstep(.004,.0,abs(fract(u.x*2.+.25)-.5)*.5);
  return vec2(.80+.13*paper+.10*fb(u+9.,5.)-pat*.13-seam*.25, paper*.5+pat*.22-seam*.8);
}
vec2 carpet(vec2 u){    // 短い毛のカーペット
  float a=v(u*220.,220.),b=v(u*vec2(130.,300.)+7.,1.e4),c=v(u*420.,420.),m=fb(u+5.,7.),t=fb(u+2.,24.);
  float hgt=a*.55+c*.45; return vec2(.52+.34*hgt+.24*m+.12*(t-.5)-.10*step(.86,a),hgt*(.7+.5*t));
}
vec2 tile(vec2 u){      // 天井パネル: 小さな穴と、細い溝
  float d=0.;for(int k=0;k<2;k++){float w=k==0?46.:84.;vec2 g=u*w,i=floor(g);for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 c=i+vec2(x,y);float r=hh(c+float(k)*9.,w);if(r<.45)continue;vec2 q=c+.5+(vec2(hh(c+3.,w),hh(c+5.,w))-.5)*.8;vec2 e=(g-q)*mix(vec2(1),vec2(.5,1.5),step(.8,r));d=max(d,smoothstep(.36,.12,length(e))*(r*.8+.2)*(k==0?1.:.55));}}
  float n=fb(u,30.); return vec2(.93+.07*n-d*.42, n*.35-d*.9);
}
vec2 f(vec2 u){return uLayer==0?wall(u):uLayer==1?carpet(u):tile(u);}
void main(){float e=1./1024.;vec2 c=f(uv),a=f(uv+vec2(e,0)),b=f(uv+vec2(0,e));float k=uLayer==0?2.2:uLayer==1?1.7:2.4;vec2 g=clamp(vec2(c.y-a.y,c.y-b.y)*k,-1.,1.);o=vec4(c.x,clamp(c.y,0.,1.),g*.5+.5);}`;

  // ---- 部屋の中のものすべてで使う、光の当たり方
  const LIT = TRACE + `
uniform vec3 uEye; uniform float uPower,uFlick,uTime; uniform int uTorches,uShade; uniform vec3 uTP[5],uTD[5]; uniform vec4 uBP[5]; uniform int uGlows; uniform vec4 uGP[8]; uniform vec3 uGC[8];
vec3 baked(vec4 e){return (e.rgb+e.a*uFlick*TINT)*uPower;}
vec3 probe(vec3 p,vec3 n){ // 動くものに当たる光: 床に届く光と天井に届く光から見積もる
  vec3 f=baked(lm(p.xy*uK)),c=baked(lm(p.xy*uK+vec2(float(N)*uK,0.)));return mix(mix(c,f,.5)*.85,n.z>0.?f:c,abs(n.z));
}
vec3 torch(vec3 p,vec3 n,vec3 v,float gloss,out vec3 spec){
  vec3 e=vec3(0);spec=vec3(0);
  for(int i=0;i<uTorches;i++){
    vec3 l=uTP[i]-p;float d2=dot(l,l),d=sqrt(d2);l/=d;float c=dot(-l,uTD[i]),nl=dot(n,l);
    if(d<40.&&c>.76){
      float s=smoothstep(.76,.95,c)*.30+smoothstep(.915,.985,c)*.9+smoothstep(.985,1.,c)*.5;
      if(i<uShade){Hit h;if(trace(uTP[i],-l,d-.07,h))s=0.;}
      vec3 k=vec3(1.,.94,.80)*s*12./(d2+1.6);e+=k*max(nl,0.);if(gloss>0.)spec+=k*pow(max(dot(n,normalize(l+v)),0.),mix(8.,90.,gloss))*gloss*step(0.,nl);
    }
    vec3 b=uBP[i].xyz-p;float bd=dot(b,b);e+=vec3(1.,.86,.42)*uBP[i].w*max(dot(n,b)/sqrt(bd+.01),0.)/(bd+3.);   // 照らした場所からのはね返り
  }
  for(int i=0;i<uGlows;i++){vec3 l=uGP[i].xyz-p;float d2=dot(l,l);if(d2>uGP[i].w*uGP[i].w)continue;if(uGP[i].w>8.){Hit h;float d=sqrt(d2);if(trace(uGP[i].xyz,-l/d,d-.08,h))continue;}e+=uGC[i]*(.25+max(dot(n,l)/sqrt(d2+.001),0.))/(d2*1.2+1.1)*smoothstep(uGP[i].w,0.,sqrt(d2));}
  return e;
}
`;
  // ---- 床・天井・壁
  const ROOM_V = HEAD + `layout(location=0)in vec3 aP;layout(location=1)in vec2 aL;layout(location=2)in vec2 aU;layout(location=3)in vec2 aM;uniform mat4 uVP;out vec3 vP;out vec2 vL,vU;flat out ivec2 vM;
void main(){vP=aP;vL=aL;vU=aU;vM=ivec2(aM+.5);gl_Position=uVP*vec4(aP,1);}`;
  const ROOM_F = HEAD + NOISE + LIT + `
in vec3 vP;in vec2 vL,vU;flat in ivec2 vM;out vec4 o; uniform sampler2DArray uMat; uniform sampler2D uArt; uniform vec4 uOcc[6]; uniform int uOccs,uMirror;
// 0カーペット 1天井 2壁紙 3幅木 4オフィスの床 5オフィスの壁 6書類棚 7段ボール 8落書き 9床の矢印 10オフィスの天井
void main(){
  int m=vM.x,d=vM.y; vec3 v=normalize(uEye-vP); float far=length(uEye-vP);
  vec3 n=d==4?vec3(0,0,1):d==5?vec3(0,0,-1):d==0?vec3(-1,0,0):d==1?vec3(0,-1,0):d==2?vec3(1,0,0):vec3(0,1,0),tx,ty;
  vec2 q; if(d>3){q=vP.xy;tx=vec3(1,0,0);ty=vec3(0,1,0);}else{bool ax=d==0||d==2;q=vec2(ax?vP.y:vP.x,vP.z);tx=ax?vec3(0,1,0):vec3(1,0,0);ty=vec3(0,0,1);}
  vec4 e=textureLod(uLight,vL,0.); vec3 E=baked(e),col; float gloss=0.,bump=1.; vec2 s=vec2(0); vec3 emit=vec3(0); float seed=float(d)*37.+floor(d>3?0.:(d==0||d==2)?vP.x+.5:vP.y+.5)*11.;
  bool ink=m==8,tape=m==9; if(ink)m=2; if(tape)m=0; bool officeWall=m==5;
  if(m==0){
    vec4 t=texture(uMat,vec3(q/1.7,1.)),t2=texture(uMat,vec3(q.yx/4.3+.31,1.)); s=(t.ba-.5)*2.; float big=fbm(q*.16+3.),wet=smoothstep(.56,.72,fbm(q*.23+20.)),dirt=fbm(q*1.1+7.);
    col=vec3(.62,.51,.175)*(t.r*.95+t2.r*.35-.18)*(.72+.42*big)*(.86+.22*dirt); col=mix(col,col*vec3(.52,.49,.46),wet*.8); gloss=wet*.12; bump=.9*(.4+t.g);
  }else if(m==1||m==10){
    ivec2 c=ivec2(floor(q));vec4 g=cell(c);vec2 f=fract(q);float w=max(fwidth(q.x),fwidth(q.y));
    if(g.b>.5){          // 照明。2マスで1つ。乳白のカバーごしに、管がうっすら見える
      bool wide=cell(c+ivec2(1,0)).b>.5&&(c.x==0||cell(c-ivec2(1,0)).b<.5)||cell(c-ivec2(1,0)).b>.5&&cell(c+ivec2(1,0)).b<.5; vec2 l=f; bool first=wide?cell(c+ivec2(1,0)).b>.5:cell(c+ivec2(0,1)).b>.5;
      vec2 u=wide?vec2((f.x+(first?0.:1.))*.5,f.y):vec2((f.y+(first?0.:1.))*.5,f.x); vec2 b=min(u,1.-u)*vec2(2.,1.); float rim=smoothstep(.055,.07,min(b.x,b.y));
      float tube=.80+.28*(exp(-pow((u.y-.3)*9.,2.))+exp(-pow((u.y-.7)*9.,2.)))*smoothstep(0.,.12,b.x),lens=.95+.05*sin(u.x*220.)*sin(u.y*110.)*smoothstep(.02,.0,w);
      float on=g.b<1.5?1.:g.b<2.5?uFlick:0.; emit=GLOW*rim*tube*lens*on*uPower*2.6; col=mix(vec3(.74),vec3(.60,.60,.55)*(.8+.2*tube),rim); if(on*uPower<.02)col*=.92;
    }else{
      vec4 t=texture(uMat,vec3(f,2.)); vec2 b=min(f,1.-f); float bar=1.-smoothstep(.030-w,.030+w,min(b.x,b.y)),lip=smoothstep(.075,.03,min(b.x,b.y)); s=(t.ba-.5)*2.*(1.-bar); float tone=.90+.12*h21(vec2(c)+.5),leak=smoothstep(.62,.80,fbm(q*.35+40.));
      col=(m==1?vec3(.80,.745,.50):vec3(.80,.80,.78))*t.r*tone; col=mix(col,vec3(.50,.36,.14)*t.r,leak*.55*step(float(m),5.)); col=mix(col,m==1?vec3(.80,.77,.62):vec3(.82),bar); E*=1.-lip*.22*(1.-bar);
    }
  }else if(m==2){
    vec4 t=texture(uMat,vec3(q/2.,0.));s=(t.ba-.5)*2.; float a=fbm(q*vec2(.35,.5)+seed),drip=fbm(vec2(q.x*2.6+seed,q.y*.32)),low=smoothstep(1.1,.0,vP.z),hi=smoothstep(H-1.3,H,vP.z);
    col=vec3(.80,.695,.185)*t.r*(.78+.36*a); col=mix(col,col*vec3(.66,.56,.40),smoothstep(.52,.76,drip)*(hi*.9+.22)); col=mix(col,col*vec3(.62,.58,.50),low*smoothstep(.35,.7,a)*.75); float peel=smoothstep(.775,.785,fbm(q*1.1+seed*1.7)); col=mix(col,vec3(.80,.72,.38)*(.8+.3*t.g),peel*.8); bump=.9;
  }else if(m==3){col=vec3(.90,.83,.50)*(.80+.25*fbm(q*3.+seed)); gloss=.18; if(cell(ivec2(floor(vP.xy+n.xy*.3))).g>.5)col=vec3(.10,.10,.10);}
  else if(m==4){ // 灰色のオフィスの、つやのある暗い床
    float t=fbm(q*6.),k=fbm(q*.7+9.);col=vec3(.10,.083,.066)*(.7+.5*t)*(.8+.4*k);gloss=.55;s=(h22(floor(q*160.))-.5)*.05;
  }else if(m==5){float a=fbm(q*.5+seed);col=vec3(.76,.76,.735)*(.86+.18*a)*(.96+.06*vn(q*90.));s=(h22(floor(q*70.))-.5)*.12;}
  else if(m==6){ // 書類棚: 引き出し4段
    col=vec3(.40,.41,.40)*(.86+.2*fbm(q*3.));gloss=.35;
    if(d<4){vec2 f=vec2(fract(q.x),vP.z/2.2*4.);float r=fract(f.y),w=.02;float gap=smoothstep(.045,.02,min(r,1.-r)*.55)+smoothstep(.05,.03,min(f.x,1.-f.x));vec2 k=vec2(f.x-.5,r-.62);float knob=step(abs(k.x),.13)*step(abs(k.y),.05),card=step(abs(k.x),.10)*step(abs(k.y+.22),.06);col*=1.-.72*clamp(gap,0.,1.);col=mix(col,vec3(.62),knob);col=mix(col,vec3(.70,.68,.58),card);E*=1.-.4*step(abs(k.x),.15)*step(-.12,k.y)*step(k.y,-.04);}
  }else{col=vec3(.50,.355,.20)*(.82+.24*fbm(q*vec2(9.,3.)));if(d<4){float f=fract(q.x);col=mix(col,vec3(.62,.52,.33),step(abs(f-.5),.06)*.8);}else col*=.9;}
  if(ink){float a=texture(uArt,vU).a;col=mix(col,vec3(.045,.04,.035),a*.88);s*=1.-a*.6;}
  if(tape){vec4 a=texture(uArt,vU);if(a.a<.5)discard;col=vec3(.80,.78,.70)*(.85+.2*vn(q*40.));s=vec2(0);}
  float blur=smoothstep(16.,3.,far);vec3 nn=normalize(n+(tx*s.x+ty*s.y)*bump*.75*blur);
  if(d<4)E*=1.+dot(s,vec2(.10,.42))*bump*blur; else E*=1.+(s.x*.22+s.y*.22)*bump*blur;            // 上から来る光で、細かなでこぼこに陰をつける
  if(d==4)for(int i=0;i<uOccs;i++){float r=length(vP.xy-uOcc[i].xy);E*=1.-uOcc[i].w*exp(-r*r/(uOcc[i].z*uOcc[i].z));}
  vec3 sp;vec3 T=torch(vP,nn,v,gloss,sp);vec3 c=col*(E+T+.0009)+sp*.5+emit;
  if(m==4&&uMirror>0){                 // 床への映りこみ
    vec3 sum=vec3(0);float fr=.045+.75*pow(1.-max(dot(v,n),0.),5.);for(int i=0;i<4;i++){vec2 r=h22(gl_FragCoord.xy+fract(uTime)*91.+float(i)*17.3);vec3 rd=reflect(-v,normalize(vec3((r-.5)*.085,1.)));Hit h;
    if(trace(vP+vec3(0,0,.01),rd,120.,h)){vec3 x=albedo(h)*baked(lm(lmOf(h)));if(h.kind==1){float l=cell(h.c).b;if(l>.5&&l<2.5)x=GLOW*2.6*uPower*(l<1.5?1.:uFlick);}sum+=min(x,vec3(2.));}}
    c+=sum*.25*fr;
  }
  c=mix(c,(e.rgb+e.a*uFlick*TINT)*uPower*vec3(.8,.72,.35)*.5,1.-exp(-far*.0045));       // うっすらしたほこり
  o=vec4(c,1);
}`;

  // ---- ブレーカー・出口・看板などの箱
  const BOX_V = HEAD + `layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec2 aU;uniform mat4 uVP;uniform vec3 uC,uS,uX,uY;out vec3 vP,vN,vQ;out vec2 vU;
void main(){vec3 z=cross(uX,uY),q=aP*uS;vQ=aP;vU=aU;vP=uC+uX*q.x+uY*q.y+z*q.z;vN=uX*aN.x+uY*aN.y+z*aN.z;gl_Position=uVP*vec4(vP,1);}`;
  const BOX_F = HEAD + NOISE + LIT + `
in vec3 vP,vN,vQ;in vec2 vU;out vec4 o;uniform vec3 uColor,uEmit;uniform float uGloss;uniform vec4 uTile;uniform sampler2D uArt;uniform int uStyle;
void main(){
  vec3 n=normalize(vN),v=normalize(uEye-vP),c=uColor*(.84+.24*fbm(vP.xy*3.+vP.z*4.)),em=uEmit;float g=uGloss;
  if(uStyle==1&&vQ.x>.99){vec4 t=texture(uArt,uTile.xy+vec2(vU.x,1.-vU.y)*uTile.zw);c=t.rgb*uColor;em=t.rgb*uEmit;}
  if(uStyle==2&&vQ.x>.99){vec2 b=abs(vU-.5);float e=smoothstep(.41,.42,b.x)+smoothstep(.45,.455,b.y);c*=1.-.12*step(e,.5)-.25*smoothstep(.02,.0,abs(b.x-.42))*step(b.y,.455);c*=.8+.3*fbm(vU*vec2(4.,9.));}
  vec3 sp,T=torch(vP+n*.02,n,v,g,sp),E=probe(vP+n*.2,n);o=vec4(c*(E+T+.0009)+sp*.6+em,1);
}`;

  // ---- 管（怪物の体、配線、びんなど）
  const TUBE_V = HEAD + `layout(location=0)in vec3 aP;layout(location=1)in vec4 iA;layout(location=2)in vec4 iB;layout(location=3)in vec4 iC;uniform mat4 uVP;out vec3 vP,vN;out vec4 vC;
void main(){vec3 d=iB.xyz-iA.xyz;float l=max(length(d),1e-4);d/=l;vec3 x=normalize(abs(d.z)<.9?cross(d,vec3(0,0,1)):cross(d,vec3(1,0,0))),y=cross(d,x);bool e=aP.z>0.;float r=e?iB.w:iA.w,z=e?aP.z-1.:aP.z;vN=normalize(x*aP.x+y*aP.y+d*z);vP=(e?iB.xyz:iA.xyz)+(x*aP.x+y*aP.y+d*z)*r;vC=iC;gl_Position=uVP*vec4(vP,1);}`;
  const TUBE_F = HEAD + LIT + `
in vec3 vP,vN;in vec4 vC;out vec4 o;
void main(){vec3 n=normalize(vN+(fract(sin(floor(vP*46.)*vec3(12.9,78.2,37.7)+vP.yzx*3.)*437.5)-.5)*.5),v=normalize(uEye-vP),sp,T=torch(vP+n*.03,n,v,vC.a,sp),E=probe(vP,n);float f=pow(1.-max(dot(n,v),0.),4.);vec3 r=probe(vP,reflect(-v,n));o=vec4(vC.rgb*(E+T+.0006)+sp*.45+r*f*vC.a*.35,1);}`;

  // ---- 仲間の体。丸い形をなめらかにつないで描く
  const BODY_V = HEAD + `layout(location=0)in vec3 aP;uniform mat4 uVP;uniform vec3 uC;uniform vec2 uA;out vec3 vP;
void main(){vec3 q=aP*vec3(1.9,1.9,1.75)+vec3(0,0,1.6);vP=uC+vec3(q.x*uA.x-q.y*uA.y,q.x*uA.y+q.y*uA.x,q.z);gl_Position=uVP*vec4(vP,1);}`;
  const BODY_F = HEAD + NOISE + LIT + `
in vec3 vP;out vec4 o;uniform mat4 uVP;uniform vec3 uC,uBand;uniform vec2 uA;uniform vec4 uJ[14],uK2[14];uniform vec3 uHead,uFace;uniform float uLamp;
float cap(vec3 p,vec4 a,vec4 b){vec3 d=b.xyz-a.xyz,q=p-a.xyz;float t=clamp(dot(q,d)/max(dot(d,d),1e-5),0.,1.);return length(q-d*t)-mix(a.w,b.w,t);}
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
int id;
float map(vec3 p){
  float s=1e3;for(int i=0;i<9;i++)s=sm(s,cap(p,uJ[i],uK2[i]),.13);s=sm(s,cap(p,uJ[9],uK2[9]),.10);   // 体と頭巾
  float g=min(min(cap(p,uJ[10],uK2[10]),cap(p,uJ[11],uK2[11])),cap(p,uJ[12],uK2[12]));                 // 靴と背中の筒
  float c=cap(p,uJ[13],uK2[13])-.0;id=0;float m=s;if(g<m){m=g;id=1;}if(c<m){m=c;id=2;}return m;
}
void main(){
  vec3 rd=normalize(vP-uEye),ro=uEye-uC;mat2 R=mat2(uA.x,-uA.y,uA.y,uA.x);ro.xy=R*ro.xy;vec3 d=rd;d.xy=R*d.xy;
  vec3 iv=1./(d+sign(d)*1e-6+1e-9),c0=(vec3(-1.9,-1.9,-.15)-ro)*iv,c1=(vec3(1.9,1.9,3.35)-ro)*iv,lo=min(c0,c1),hi=max(c0,c1);float t=max(max(max(lo.x,lo.y),lo.z),.02),end=min(min(hi.x,hi.y),hi.z);bool hit=false;
  for(int i=0;i<64&&t<end;i++){float s=map(ro+d*t);if(s<.004){hit=true;break;}t+=s*.92;}
  if(!hit)discard;vec3 p=ro+d*t;map(p);int k=id;vec2 e=vec2(.012,0);
  vec3 n=normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));
  vec3 col=vec3(.66,.61,.50);float g=.22;
  if(k==1){col=vec3(.045,.045,.05);g=.3;}else if(k==2){col=vec3(.05);g=.45;}
  else{
    float fold=fbm(vec2(atan(p.y,p.x)*2.2,p.z*3.4)+uBand.xy*5.);n=normalize(n+vec3(fold-.5,fbm(p.zy*4.+3.)-.5,fbm(p.xz*4.)-.5)*.34);col*=.80+.32*fold;
    vec3 h=p-uHead;if(length(h)<.36&&dot(normalize(h),uFace)>.60&&h.z>-.16&&h.z<.17){col=vec3(.012,.014,.016);g=1.;n=normalize(h);}   // 顔の窓
    else if(abs(length(p-mix(uJ[5].xyz,uK2[5].xyz,.45))-.0)<.17||abs(length(p-mix(uJ[7].xyz,uK2[7].xyz,.45)))<.17||abs(p.z-1.98)<.045&&length(p.xy)<.6)col=uBand;
  }
  vec3 w=vec3(uA.x*p.x-uA.y*p.y,uA.y*p.x+uA.x*p.y,p.z)+uC,nw=vec3(uA.x*n.x-uA.y*n.y,uA.y*n.x+uA.x*n.y,n.z),v=-rd,sp,T=torch(w+nw*.12,nw,v,g,sp),E=probe(w,nw);float f=pow(1.-max(dot(nw,v),0.),4.);
  vec3 c=col*(E+T+.0009)+sp*.5+probe(w,reflect(rd,nw))*(f*.5+.05)*g;
  if(k==2&&uLamp>.5){float l=smoothstep(.13,.02,length(p-uK2[13].xyz-uFace*.10));c+=vec3(1.,.95,.82)*l*14.;}
  o=vec4(c,1);vec4 q=uVP*vec4(w,1);gl_FragDepth=clamp(q.z/q.w*.5+.5,0.,1.);
}`;

  // ---- 仕上げ
  const DOWN = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D uT;uniform vec2 uPx;uniform float uFirst;
void main(){vec3 s=texture(uT,uv).rgb*4.;s+=texture(uT,uv+uPx*vec2(1,1)).rgb+texture(uT,uv+uPx*vec2(-1,1)).rgb+texture(uT,uv+uPx*vec2(1,-1)).rgb+texture(uT,uv-uPx).rgb;s/=8.;if(uFirst>.5)s=min(s,vec3(30.));o=vec4(s,1);}`;
  const UP = HEAD + `in vec2 uv;out vec4 o;uniform sampler2D uT;uniform vec2 uPx;uniform float uGain;
void main(){vec3 s=vec3(0);for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)s+=texture(uT,uv+uPx*vec2(x,y)).rgb*(x==0?2.:1.)*(y==0?2.:1.);o=vec4(s/16.*uGain,1);}`;
  const METER = HEAD + `out vec4 o;uniform sampler2D uT,uOld;uniform float uStep;
void main(){float s=0.,w=0.;for(int y=0;y<8;y++)for(int x=0;x<8;x++){vec2 p=(vec2(x,y)+.5)/8.;float k=1.-.6*length(p-.5);s+=log(max(dot(texture(uT,p).rgb,vec3(.3,.6,.1)),.0004))*k;w+=k;}float n=exp(s/w),a=texelFetch(uOld,ivec2(0),0).r;o=vec4(a>0.?mix(a,n,uStep):n);}`;
  const GRADE = HEAD + NOISE + `in vec2 uv;out vec4 o;uniform sampler2D uT,uBloom,uMeter;uniform mat3 uTurn;uniform vec2 uTan;uniform float uGain,uFade,uBlur,uWarm;
vec3 tone(vec3 x){x*=.82;return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){
  vec3 d=vec3((uv*2.-1.)*uTan,-1.),q=uTurn*d;vec2 old=q.xy/-q.z/uTan*.5+.5,mv=clamp((uv-old)*uBlur,-.05,.05);vec3 c=vec3(0);float j=h21(gl_FragCoord.xy);   // 首を振ったときのぶれ
  for(int i=0;i<8;i++)c+=texture(uT,uv+mv*((float(i)+j)/8.-.5)).rgb;c/=8.;c=mix(c,texture(uBloom,uv).rgb,.13);
  float a=texelFetch(uMeter,ivec2(0),0).r,ex=clamp(.35/pow(max(a,.0005),.62),.4,7.);c*=ex*uGain;
  vec2 k=uv-.5;c*=1.-dot(k,k)*.75;c=tone(c);c=mix(c,c*c*(3.-2.*c),.35);float y=dot(c,vec3(.3,.59,.11));c=mix(vec3(y),c,1.04);c=mix(c,c*vec3(.95,1.05,.80)+vec3(.005,.008,.0),uWarm);c=pow(c,vec3(1./2.2));o=vec4(c*uFade,1);
}`;
  // 古いビデオカメラの画質: 色のにじみ、輪郭のふちどり、ざらつき、テープの傷
  const TAPE = HEAD + NOISE + `in vec2 uv;out vec4 o;uniform sampler2D uT;uniform vec2 uSize;uniform float uTime,uAmount,uGlitch;
void main(){
  vec2 k=uv-.5;float A=uAmount;vec2 p=.5+k*(1.+dot(k,k)*.10*A-.018*A);float ln=floor(p.y*480.),fr=floor(uTime*30.);
  float jit=(h21(vec2(ln,fr))-.5)*.0011*A,band=smoothstep(.028,.0,uv.y)*A;jit+=band*(.012+.03*(h21(vec2(ln,fr+7.))-.5));
  float roll=fract(uTime*.07),tear=exp(-pow((uv.y-roll)*26.,2.));jit+=tear*(vn(vec2(ln*.21,uTime*9.))-.5)*(.004*A+.09*uGlitch);jit+=uGlitch*(vn(vec2(uv.y*7.,fr*.7))-.5)*.06*step(.55,vn(vec2(uv.y*3.,fr*.31)));
  p.x+=jit;float px=1./mix(1500.,430.,A);vec3 c=vec3(0);float y=0.,wide=0.;vec2 iq=vec2(0);
  for(int i=-3;i<=3;i++){float g=exp(-float(i*i)*.30);y+=dot(texture(uT,p+vec2(float(i)*px*.42,0)).rgb,vec3(.299,.587,.114))*g;wide+=g;}y/=wide;
  float back=0.;for(int i=1;i<=4;i++)back+=dot(texture(uT,p-vec2(float(i)*px*1.35,0)).rgb,vec3(.299,.587,.114));back*=.25;y+=clamp(y-back,-.22,.22)*.42*A;
  float cw=0.;for(int i=-4;i<=4;i++){float g=exp(-float(i*i)*.12);vec3 t=texture(uT,p+vec2(float(i)*.0042*A+.0045*A,0.002*A)).rgb;iq+=vec2(dot(t,vec3(.596,-.274,-.322)),dot(t,vec3(.211,-.523,.312)))*g;cw+=g;}iq/=cw;
  float grain=(h21(vec2(floor(uv.x*uSize.x*mix(1.,.45,A)),ln)+fr*3.7)-.5)+(vn(vec2(uv.x*260.,ln*.9)+fr*13.)-.5)*.9;y+=grain*(.030+.045*A)*(1.-.45*y)*mix(.55,1.,A);
  iq+=(vec2(vn(vec2(uv.x*22.,uv.y*70.)+fr*5.),vn(vec2(uv.x*22.,uv.y*70.)-fr*7.))-.5)*.030*A;iq*=mix(1.,.93,A);
  float ds=h21(vec2(ln,fr*1.3));if(ds>1.-.0016*A-.05*uGlitch-band*.35){float x0=h21(vec2(ln+3.,fr)),l=.01+.05*h21(vec2(ln+9.,fr));y+=step(x0,uv.x)*step(uv.x,x0+l)*(1.-(uv.x-x0)/l)*.75*max(A,uGlitch);}
  y+=band*(h21(vec2(uv.x*300.,ln+fr))-.45)*.5;y*=1.-.05*A*mod(ln,2.);
  c=vec3(y+.956*iq.x+.621*iq.y,y-.272*iq.x-.647*iq.y,y-1.106*iq.x+1.703*iq.y);
  vec2 e=smoothstep(vec2(0),vec2(.006,.008)*A+1e-4,p)*smoothstep(vec2(0),vec2(.006,.008)*A+1e-4,1.-p);c*=e.x*e.y;c=c*(1.-.03*A)+.022*A*e.x*e.y;o=vec4(c,1);
}`;
  return { QUAD, BAKE, RESOLVE, PAINT, ROOM_V, ROOM_F, BOX_V, BOX_F, TUBE_V, TUBE_F, BODY_V, BODY_F, DOWN, UP, METER, GRADE, TAPE };
})();
