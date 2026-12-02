/* AVTOOLS pixel mask designer.
   Layers (shapes, text, brush strokes, freehand and pen paths) are kept as vectors in full-resolution
   pixel units, rendered to a scaled preview while editing and at full size on export. */
(function(){
"use strict";
var $=function(id){return document.getElementById(id)};
var clamp=function(v,a,b){return Math.max(a,Math.min(b,v))};
var esc=function(s){return String(s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})};
var R2D=180/Math.PI, D2R=Math.PI/180;
var MAXDIM=16384;
var STORE="avtools-mask-v1";

/* ---------------- Data ---------------- */
var S={W:1920,H:1080,base:0,invert:false,layers:[]};
var uid=1, selId=null, tool="select", view="mask";
var brush={size:80,pressure:true,smooth:40};

var PRESETS=[
 ["HD 1920 × 1080",1920,1080],["UHD 3840 × 2160",3840,2160],["DCI 4K 4096 × 2160",4096,2160],["DCI 2K 2048 × 1080",2048,1080],
 ["720p 1280 × 720",1280,720],["8K UHD 7680 × 4320",7680,4320],["Portrait HD 1080 × 1920",1080,1920],["Portrait UHD 2160 × 3840",2160,3840],
 ["Square 1080 × 1080",1080,1080],["Square 2048 × 2048",2048,2048],["Square 4096 × 4096",4096,4096],
 ["Wide 3 × HD 5760 × 1080",5760,1080],["Wide 4 × HD 7680 × 1080",7680,1080],["Wide 2 × UHD 7680 × 2160",7680,2160]
];

var SHAPES={rect:"Rectangle",ellipse:"Ellipse",poly:"Polygon",star:"Star",ring:"Ring",frame:"Full frame"};
var MODES={add:"Add",sub:"Subtract",int:"Intersect"};
var OPS={add:"source-over",sub:"destination-out",int:"destination-in"};
var CURVES={
 linear:["Linear",function(t){return t}],
 smooth:["Smooth (S-curve)",function(t){return t*t*(3-2*t)}],
 easein:["Ease in (slow start)",function(t){return t*t}],
 easeout:["Ease out (fast start)",function(t){return 1-(1-t)*(1-t)}],
 sharp:["Sharp",function(t){return t*t*t}],
 soft:["Soft",function(t){return Math.sqrt(t)}],
 blend:["Edge blend (γ 2.2)",function(t){return Math.pow(t*t*(3-2*t),1/2.2)}]
};
function curveFn(k){return (CURVES[k]||CURVES.linear)[1]}

var FONTS=[
 ["Arial","s",[400,700]],["Helvetica","s",[400,700]],["Verdana","s",[400,700]],["Tahoma","s",[400,700]],["Trebuchet MS","s",[400,700]],
 ["Georgia","s",[400,700]],["Times New Roman","s",[400,700]],["Courier New","s",[400,700]],["Impact","s",[400]],
 ["Inter","g",[300,400,700,900]],["Roboto","g",[300,400,700,900]],["Montserrat","g",[300,400,700,900]],["Poppins","g",[300,400,700,900]],
 ["Raleway","g",[300,400,700,900]],["Oswald","g",[300,400,700]],["Barlow Condensed","g",[300,400,700,900]],["Space Grotesk","g",[300,400,700]],
 ["Bebas Neue","g",[400]],["Anton","g",[400]],["Archivo Black","g",[400]],["Black Ops One","g",[400]],["Orbitron","g",[400,700,900]],
 ["Righteous","g",[400]],["Playfair Display","g",[400,700,900]],["Merriweather","g",[300,400,700,900]],["Lobster","g",[400]],
 ["Pacifico","g",[400]],["Caveat","g",[400,700]],["Permanent Marker","g",[400]],["Press Start 2P","g",[400]],
 ["JetBrains Mono","g",[300,400,700]],["Source Code Pro","g",[300,400,700,900]]
];
var WNAMES={100:"Thin",200:"Extra light",300:"Light",400:"Regular",500:"Medium",600:"Semibold",700:"Bold",800:"Extra bold",900:"Black"};
function fontInfo(n){for(var i=0;i<FONTS.length;i++)if(FONTS[i][0]===n)return FONTS[i];return null}

function baseLayer(type,name){
  return {id:uid++,type:type,name:name,visible:true,mode:"add",opacity:100,invert:false,
    feather:0,fdir:"center",fcurve:"linear",
    fill:{type:"solid",a:100,b:0,angle:0,start:0,end:100,curve:"linear"}};
}
function nextName(base){
  var n=0;S.layers.forEach(function(l){var m=l.name.match(new RegExp("^"+base.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+" (\\d+)$"));if(m)n=Math.max(n,+m[1])});
  return base+" "+(n+1);
}
function newShape(shape,cx,cy,w,h){
  var L=baseLayer("shape",nextName(SHAPES[shape]));
  L.shape=shape;L.cx=cx;L.cy=cy;L.w=w;L.h=h;L.rot=0;L.radius=0;L.sides=6;L.points=5;L.inner=50;L.stroke=0;
  return L;
}
function newText(cx,cy){
  var L=baseLayer("text",nextName("Text"));
  L.text="TEXT";L.font="Inter";L.weight=700;L.italic=false;L.size=Math.round(Math.min(S.W,S.H)/5);L.spacing=0;L.lh=1.1;L.align="center";
  L.cx=cx;L.cy=cy;L.rot=0;L.stroke=0;
  return L;
}
function newBrush(name){var L=baseLayer("brush",nextName(name||"Brush"));L.strokes=[];return L}
function newPath(pts,smooth,pen){var L=baseLayer("path",nextName(pen?"Pen shape":"Freehand"));L.pts=pts;L.smooth=smooth;L.pen=!!pen;L.stroke=0;return L}

function selLayer(){for(var i=0;i<S.layers.length;i++)if(S.layers[i].id===selId)return S.layers[i];return null}
function idx(L){return S.layers.indexOf(L)}

/* ---------------- Geometry ---------------- */
var MC=document.createElement("canvas").getContext("2d");
var HAS_LS="letterSpacing" in CanvasRenderingContext2D.prototype;
function fontStr(L){return (L.italic?"italic ":"")+L.weight+" "+L.size+"px \""+String(L.font).replace(/"/g,"")+"\", sans-serif"}
function setLS(c,sp){if(HAS_LS)c.letterSpacing=(sp||0)+"px"}
function lineWidth(c,s,sp){
  if(!s)return 0;
  if(HAS_LS||!sp)return c.measureText(s).width;
  var w=0,ch=Array.from(s);for(var i=0;i<ch.length;i++)w+=c.measureText(ch[i]).width;
  return w+sp*(ch.length-1);
}
function textLayout(L){
  MC.font=fontStr(L);setLS(MC,L.spacing);
  var lines=String(L.text).split("\n"),ws=lines.map(function(l){return lineWidth(MC,l,L.spacing)});
  var lh=L.size*L.lh;
  return {lines:lines,widths:ws,w:Math.max(1,Math.max.apply(null,ws)),h:Math.max(1,lines.length*lh),lh:lh};
}
function aabb(L){
  var x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,pad=0;
  function add(x,y,p){if(x-p<x0)x0=x-p;if(y-p<y0)y0=y-p;if(x+p>x1)x1=x+p;if(y+p>y1)y1=y+p}
  if(L.type==="path"){for(var i=0;i<L.pts.length;i+=2)add(L.pts[i],L.pts[i+1],0);pad=L.stroke/2}
  else{L.strokes.forEach(function(st){if(st.e)return;var r=st.s/2;for(var i=0;i<st.p.length;i+=3)add(st.p[i],st.p[i+1],r)})}
  if(x0===Infinity)return {cx:0,cy:0,w:0,h:0,rot:0};
  return {cx:(x0+x1)/2,cy:(y0+y1)/2,w:x1-x0+pad*2,h:y1-y0+pad*2,rot:0};
}
/* Box used for handles, hit testing and gradient fills */
function box(L){
  if(L.type==="shape"){
    if(L.shape==="frame")return {cx:S.W/2,cy:S.H/2,w:S.W,h:S.H,rot:0};
    return {cx:L.cx,cy:L.cy,w:L.w,h:L.h,rot:L.rot};
  }
  if(L.type==="text"){var t=textLayout(L);return {cx:L.cx,cy:L.cy,w:t.w,h:t.h,rot:L.rot}}
  return aabb(L);
}
function toWorld(B,lx,ly){var r=B.rot*D2R,c=Math.cos(r),s=Math.sin(r);return {x:B.cx+lx*c-ly*s,y:B.cy+lx*s+ly*c}}
function toLocal(B,x,y){var r=B.rot*D2R,c=Math.cos(r),s=Math.sin(r),dx=x-B.cx,dy=y-B.cy;return {x:dx*c+dy*s,y:-dx*s+dy*c}}

/* ---------------- Drawing ---------------- */
function roundRect(c,x,y,w,h,r){
  if(r<=0){c.rect(x,y,w,h);return}
  c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();
}
function shapePath(c,L){
  var w=L.w/2,h=L.h/2,i,a,n;
  switch(L.shape){
  case "rect":roundRect(c,-w,-h,L.w,L.h,Math.min(L.radius,w,h));break;
  case "ellipse":c.ellipse(0,0,Math.max(w,.01),Math.max(h,.01),0,0,Math.PI*2);break;
  case "ring":
    var k=clamp(L.inner,1,99)/100;
    c.ellipse(0,0,Math.max(w,.01),Math.max(h,.01),0,0,Math.PI*2);c.closePath();
    c.moveTo(w*k,0);c.ellipse(0,0,Math.max(w*k,.01),Math.max(h*k,.01),0,0,Math.PI*2,true);c.closePath();break;
  case "poly":
    n=clamp(Math.round(L.sides),3,64);
    for(i=0;i<n;i++){a=-Math.PI/2+i*2*Math.PI/n;c[i?"lineTo":"moveTo"](Math.cos(a)*w,Math.sin(a)*h)}c.closePath();break;
  case "star":
    n=clamp(Math.round(L.points),3,64);var ir=clamp(L.inner,1,99)/100;
    for(i=0;i<n*2;i++){a=-Math.PI/2+i*Math.PI/n;var r=i%2?ir:1;c[i?"lineTo":"moveTo"](Math.cos(a)*w*r,Math.sin(a)*h*r)}c.closePath();break;
  }
}
function pathPoly(c,p,smooth){
  var n=p.length/2,i,j;if(n<2)return;
  if(!smooth||n<3){c.moveTo(p[0],p[1]);for(i=1;i<n;i++)c.lineTo(p[i*2],p[i*2+1]);c.closePath();return}
  c.moveTo((p[(n-1)*2]+p[0])/2,(p[(n-1)*2+1]+p[1])/2);
  for(i=0;i<n;i++){j=(i+1)%n;c.quadraticCurveTo(p[i*2],p[i*2+1],(p[i*2]+p[j*2])/2,(p[i*2+1]+p[j*2+1])/2)}
  c.closePath();
}
function drawStroke(c,st,col){
  var p=st.p,n=p.length/3,i;
  c.globalCompositeOperation=st.e?"destination-out":"source-over";
  c.fillStyle=c.strokeStyle=col||"#fff";c.lineCap="round";c.lineJoin="round";
  if(n===1){c.beginPath();c.arc(p[0],p[1],Math.max(.25,st.s*(st.pr?p[2]:1)/2),0,Math.PI*2);c.fill()}
  else if(!st.pr){
    c.lineWidth=st.s;c.beginPath();c.moveTo(p[0],p[1]);
    for(i=1;i<n-1;i++)c.quadraticCurveTo(p[i*3],p[i*3+1],(p[i*3]+p[i*3+3])/2,(p[i*3+1]+p[i*3+4])/2);
    c.lineTo(p[(n-1)*3],p[(n-1)*3+1]);c.stroke();
  }else{
    for(i=1;i<n;i++){c.lineWidth=Math.max(.5,st.s*(p[i*3-1]+p[i*3+2])/2);c.beginPath();c.moveTo(p[i*3-3],p[i*3-2]);c.lineTo(p[i*3],p[i*3+1]);c.stroke()}
  }
  c.globalCompositeOperation="source-over";
}
function drawText(c,L){
  var t=textLayout(L);
  c.font=fontStr(L);setLS(c,L.spacing);c.textAlign="left";c.textBaseline="middle";
  var manual=!HAS_LS&&L.spacing;
  t.lines.forEach(function(line,i){
    var lw=t.widths[i],x=L.align==="left"?-t.w/2:L.align==="right"?t.w/2-lw:-lw/2,y=-t.h/2+t.lh*(i+.5);
    if(!manual){if(L.stroke>0)c.strokeText(line,x,y);else c.fillText(line,x,y);return}
    Array.from(line).forEach(function(ch){if(L.stroke>0)c.strokeText(ch,x,y);else c.fillText(ch,x,y);x+=c.measureText(ch).width+L.spacing});
  });
}
function drawCoverage(c,L){
  c.fillStyle=c.strokeStyle="#fff";
  if(L.type==="shape"){
    if(L.shape==="frame"){c.fillRect(0,0,S.W,S.H);return}
    c.save();c.translate(L.cx,L.cy);c.rotate(L.rot*D2R);c.beginPath();shapePath(c,L);
    if(L.stroke>0){c.lineWidth=L.stroke;c.lineJoin=(L.radius>0||L.shape==="ellipse"||L.shape==="ring")?"round":"miter";c.miterLimit=10;c.stroke()}
    else c.fill(L.shape==="ring"?"evenodd":"nonzero");
    c.restore();
  }else if(L.type==="text"){
    c.save();c.translate(L.cx,L.cy);c.rotate(L.rot*D2R);c.lineWidth=L.stroke;c.lineJoin="round";drawText(c,L);c.restore();
  }else if(L.type==="path"){
    c.beginPath();pathPoly(c,L.pts,L.smooth);
    if(L.stroke>0){c.lineWidth=L.stroke;c.lineJoin="round";c.stroke()}else c.fill();
  }else if(L.type==="brush"){
    L.strokes.forEach(function(st){drawStroke(c,st)});
  }
}

/* Gaussian-ish blur on the alpha channel (three box passes, edges clamped) */
function boxesFor(sigma){
  var n=3,wI=Math.sqrt(12*sigma*sigma/n+1),wl=Math.floor(wI);if(wl%2===0)wl--;var wu=wl+2;
  var m=Math.round((12*sigma*sigma-n*wl*wl-4*n*wl-3*n)/(-4*wl-4)),r=[];
  for(var i=0;i<n;i++)r.push(((i<m?wl:wu)-1)/2);return r;
}
function boxH(s,d,W,H,r){
  var k=1/(r+r+1),Wm=W-1;
  for(var y=0;y<H;y++){var o=y*W,v=(r+1)*s[o];for(var j=1;j<=r;j++)v+=s[o+(j<Wm?j:Wm)];
    for(var x=0;x<W;x++){d[o+x]=v*k;var a=x+r+1,b=x-r;v+=s[o+(a<Wm?a:Wm)]-s[o+(b>0?b:0)]}}
}
function boxV(s,d,W,H,r){
  var k=1/(r+r+1),Hm=H-1;
  for(var x=0;x<W;x++){var v=(r+1)*s[x];for(var j=1;j<=r;j++)v+=s[(j<Hm?j:Hm)*W+x];
    for(var y=0;y<H;y++){d[y*W+x]=v*k;var a=y+r+1,b=y-r;v+=s[(a<Hm?a:Hm)*W+x]-s[(b>0?b:0)*W+x]}}
}
function feather(cv,f,dir,curve){
  var W=cv.width,H=cv.height,c=cv.getContext("2d"),img=c.getImageData(0,0,W,H),d=img.data,n=W*H,i;
  var a=new Float32Array(n),t=new Float32Array(n);
  for(i=0;i<n;i++)a[i]=d[i*4+3]/255;
  var sigma=dir==="center"?f/2.56:f/1.64;
  if(sigma>=.3){boxesFor(sigma).forEach(function(r){if(r>0){boxH(a,t,W,H,r);boxV(t,a,W,H,r)}})}
  var fn=curveFn(curve),lut=new Uint8ClampedArray(1025);
  for(i=0;i<=1024;i++){var v=i/1024;if(dir==="inside")v=clamp((v-.5)*2,0,1);else if(dir==="outside")v=clamp(v*2,0,1);lut[i]=Math.round(fn(v)*255)}
  for(i=0;i<n;i++){var j=i*4;d[j]=d[j+1]=d[j+2]=255;d[j+3]=lut[(clamp(a[i],0,1)*1024+.5)|0]}
  c.putImageData(img,0,0);
}
function addStops(g,f){
  var a=f.a/100,b=f.b/100,s0=clamp(f.start/100,0,.999),s1=clamp(Math.max(f.end/100,s0+.001),0,1),fn=curveFn(f.curve),N=32;
  for(var i=0;i<=N;i++){var t=i/N;g.addColorStop(s0+(s1-s0)*t,"rgba(255,255,255,"+clamp(a+(b-a)*fn(t),0,1).toFixed(4)+")")}
}
function applyFill(c,L,s){
  var f=L.fill,B=box(L);
  c.save();c.setTransform(s,0,0,s,0,0);c.globalCompositeOperation="source-in";
  c.translate(B.cx,B.cy);c.rotate(B.rot*D2R);
  var g;
  if(f.type==="linear"){
    var t=f.angle*D2R,co=Math.cos(t),si=Math.sin(t),half=Math.abs(B.w/2*co)+Math.abs(B.h/2*si)||1;
    g=c.createLinearGradient(-co*half,-si*half,co*half,si*half);
  }else{
    c.scale(Math.max(B.w/2,.01),Math.max(B.h/2,.01));
    g=c.createRadialGradient(0,0,0,0,0,1);
  }
  addStops(g,f);c.fillStyle=g;c.fillRect(-1e5,-1e5,2e5,2e5);c.restore();
}
function mk(w,h){var c=document.createElement("canvas");c.width=w;c.height=h;return c}

/* Renders one layer's coverage at scale s into its own canvas */
function renderLayer(L,s,w,h){
  var cv=mk(w,h),c=cv.getContext("2d");
  c.setTransform(s,0,0,s,0,0);drawCoverage(c,L);c.setTransform(1,0,0,1,0,0);
  if(L.feather>0&&L.feather*s>=.4)feather(cv,L.feather*s,L.fdir,L.fcurve);
  if(L.fill.type!=="solid")applyFill(c,L,s);
  if(L.invert){c.globalCompositeOperation="xor";c.fillStyle="#fff";c.fillRect(0,0,w,h);c.globalCompositeOperation="source-over"}
  return cv;
}
var cache={};
function renderAcc(s,w,h,useCache){
  var acc=mk(w,h),a=acc.getContext("2d"),seen={};
  if(S.base){a.fillStyle="#fff";a.fillRect(0,0,w,h)}
  S.layers.forEach(function(L){
    if(!L.visible)return;
    var lc;
    if(useCache){
      var key=JSON.stringify(L)+"|"+s+"|"+w+"|"+h+"|"+fontsV+"|"+S.W+"x"+S.H;
      var e=cache[L.id];
      if(!e||e.key!==key){e={key:key,cv:renderLayer(L,s,w,h)};cache[L.id]=e}
      lc=e.cv;seen[L.id]=1;
    }else lc=renderLayer(L,s,w,h);
    a.globalAlpha=clamp(L.opacity/100,0,1);a.globalCompositeOperation=OPS[L.mode]||"source-over";
    a.drawImage(lc,0,0);
  });
  a.globalAlpha=1;a.globalCompositeOperation="source-over";
  if(useCache)Object.keys(cache).forEach(function(k){if(!seen[k])delete cache[k]});
  return acc;
}
function invertAlpha(cv){
  var o=mk(cv.width,cv.height),c=o.getContext("2d");
  c.fillStyle="#fff";c.fillRect(0,0,o.width,o.height);c.globalCompositeOperation="destination-out";c.drawImage(cv,0,0);
  return o;
}

/* ---------------- Fonts ---------------- */
var fontsV=0,cssP={},fontReq={};
function ensureFont(L){
  if(L.type!=="text")return;
  var f=fontInfo(L.font);if(!f||f[1]!=="g")return;
  if(!cssP[f[0]]){
    cssP[f[0]]=new Promise(function(res){
      var l=document.createElement("link");l.rel="stylesheet";
      l.href="https://fonts.googleapis.com/css2?family="+encodeURIComponent(f[0]).replace(/%20/g,"+")+":wght@"+f[2].join(";")+"&display=swap";
      l.onload=res;l.onerror=res;document.head.appendChild(l);
    });
  }
  var key=fontStr(L).replace(/ \d+px/," 64px");
  if(fontReq[key])return;fontReq[key]=1;
  cssP[f[0]].then(function(){return document.fonts.load(key,String(L.text)||"A")}).then(function(){fontsV++;requestRender()},function(){});
}

/* ---------------- Preview ---------------- */
var stage=$("stage"),pv=$("pv"),ov=$("ov"),pctx=pv.getContext("2d"),octx=ov.getContext("2d");
var layoutKey="",cssW=100,cssH=100,dpr=1,pS=1,refImg=null,checker=null;
function layout(){
  var box=$("stagebox"),bw=box.clientWidth-24,maxH=Math.min(window.innerHeight*.68,820);
  if(window.innerWidth<=640)bw=box.clientWidth-12;
  var w=Math.min(bw,maxH*S.W/S.H),h=w*S.H/S.W;
  var nw=Math.max(40,Math.floor(w)),nh=Math.max(20,Math.round(h)),nd=Math.min(window.devicePixelRatio||1,2);
  if(nw===cssW&&nh===cssH&&nd===dpr&&layoutKey===S.W+"x"+S.H)return;
  cssW=nw;cssH=nh;layoutKey=S.W+"x"+S.H;
  stage.style.width=cssW+"px";stage.style.height=cssH+"px";
  dpr=nd;
  var pw=Math.min(S.W,Math.round(cssW*dpr),2400);pS=pw/S.W;
  pv.width=Math.max(1,pw);pv.height=Math.max(1,Math.round(S.H*pS));
  ov.width=Math.round(cssW*dpr);ov.height=Math.round(cssH*dpr);
  cache={};requestRender();
}
var rq=0;
function requestRender(){if(!rq)rq=requestAnimationFrame(function(){rq=0;renderPreview()})}
function checkerPat(c){
  if(!checker){checker=mk(16,16);var x=checker.getContext("2d");x.fillStyle="#2a2f3a";x.fillRect(0,0,16,16);x.fillStyle="#1b1f27";x.fillRect(0,0,8,8);x.fillRect(8,8,8,8)}
  return c.createPattern(checker,"repeat");
}
function drawRef(c,w,h){
  if(!refImg){c.fillStyle=checkerPat(c);c.fillRect(0,0,w,h);return}
  c.fillStyle="#000";c.fillRect(0,0,w,h);
  var fit=$("refFit").value,iw=refImg.naturalWidth,ih=refImg.naturalHeight,dw=w,dh=h;
  if(fit!=="stretch"){var k=fit==="contain"?Math.min(w/iw,h/ih):Math.max(w/iw,h/ih);dw=iw*k;dh=ih*k}
  c.drawImage(refImg,(w-dw)/2,(h-dh)/2,dw,dh);
}
function renderPreview(){
  var w=pv.width,h=pv.height,acc=renderAcc(pS,w,h,true),al=S.invert?invertAlpha(acc):acc,c=pctx;
  c.globalCompositeOperation="source-over";c.globalAlpha=1;c.clearRect(0,0,w,h);
  if(view==="mask"){c.fillStyle="#000";c.fillRect(0,0,w,h);c.drawImage(al,0,0)}
  else if(view==="alpha"){c.fillStyle=checkerPat(c);c.fillRect(0,0,w,h);c.drawImage(al,0,0)}
  else{
    drawRef(c,w,h);
    var t=mk(w,h),x=t.getContext("2d");
    x.fillStyle="rgba("+$("tintCol").value+","+($("tintOp").value/100)+")";x.fillRect(0,0,w,h);
    x.globalCompositeOperation="destination-out";x.drawImage(al,0,0);
    c.drawImage(t,0,0);
  }
  drawOv();
}

/* ---------------- Overlay (handles, live strokes) ---------------- */
var live=null,pen=null,hover=null,guides=null,drag=null;
function K(){return cssW/S.W}
function handles(L){
  if(!L||!L.visible||(L.type==="shape"&&L.shape==="frame"))return [];
  var B=box(L),k=K(),out=[];
  if(B.w<=0&&B.h<=0)return [];
  var hs=L.type==="text"?[[-1,-1],[1,-1],[1,1],[-1,1]]:[[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]];
  hs.forEach(function(h){var p=toWorld(B,h[0]*B.w/2,h[1]*B.h/2);out.push({kind:"scale",hx:h[0],hy:h[1],x:p.x,y:p.y})});
  var r=toWorld(B,0,-B.h/2-30/k);out.push({kind:"rot",x:r.x,y:r.y});
  if(L.type==="path"&&L.pen)for(var i=0;i<L.pts.length;i+=2)out.push({kind:"vertex",i:i,x:L.pts[i],y:L.pts[i+1]});
  return out;
}
function drawOv(){
  var c=octx,k=K();c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,cssW,cssH);
  if(guides){c.strokeStyle="rgba(255,90,71,.9)";c.lineWidth=1;c.setLineDash([5,4]);c.beginPath();
    if(guides.x)c.moveTo(cssW/2+.5,0),c.lineTo(cssW/2+.5,cssH);if(guides.y)c.moveTo(0,cssH/2+.5),c.lineTo(cssW,cssH/2+.5);c.stroke();c.setLineDash([])}
  var L=selLayer();
  if(L&&tool==="select"&&L.visible&&!(L.type==="shape"&&L.shape==="frame")){
    var B=box(L);
    c.save();c.translate(B.cx*k,B.cy*k);c.rotate(B.rot*D2R);
    c.strokeStyle="#0F1115";c.lineWidth=3;c.strokeRect(-B.w*k/2,-B.h*k/2,B.w*k,B.h*k);
    c.strokeStyle="#FF5A47";c.lineWidth=1.5;c.strokeRect(-B.w*k/2,-B.h*k/2,B.w*k,B.h*k);
    c.beginPath();c.moveTo(0,-B.h*k/2);c.lineTo(0,-B.h*k/2-30);c.stroke();
    c.restore();
    handles(L).forEach(function(h){
      var x=h.x*k,y=h.y*k;c.lineWidth=1.5;
      if(h.kind==="rot"){c.beginPath();c.arc(x,y,7,0,Math.PI*2);c.fillStyle="#FF5A47";c.fill();c.strokeStyle="#0F1115";c.stroke()}
      else if(h.kind==="vertex"){c.beginPath();c.arc(x,y,5.5,0,Math.PI*2);c.fillStyle="#0F1115";c.fill();c.strokeStyle="#ECEEF2";c.stroke()}
      else{c.fillStyle="#ECEEF2";c.strokeStyle="#0F1115";c.fillRect(x-5.5,y-5.5,11,11);c.strokeRect(x-5.5,y-5.5,11,11)}
    });
  }
  if(live){
    c.save();c.scale(k,k);
    if(live.type==="stroke"){var st={p:live.p,s:live.s,pr:live.pr,e:false};c.globalAlpha=.85;drawStroke(c,st,live.e?"#FF5A47":"#ECEEF2")}
    else if(live.type==="lasso"&&live.p.length>=4){c.beginPath();c.moveTo(live.p[0],live.p[1]);for(var i=2;i<live.p.length;i+=2)c.lineTo(live.p[i],live.p[i+1]);c.closePath();
      c.fillStyle="rgba(236,238,242,.25)";c.fill();c.lineWidth=1.5/k;c.strokeStyle="#FF5A47";c.stroke()}
    else if(live.type==="box"){c.lineWidth=1.5/k;c.strokeStyle="#FF5A47";c.setLineDash([6/k,4/k]);c.strokeRect(live.x,live.y,live.w,live.h);c.setLineDash([])}
    c.restore();
  }
  if(pen&&pen.pts.length){
    c.strokeStyle="#FF5A47";c.lineWidth=1.5;c.beginPath();c.moveTo(pen.pts[0]*k,pen.pts[1]*k);
    for(var j=2;j<pen.pts.length;j+=2)c.lineTo(pen.pts[j]*k,pen.pts[j+1]*k);
    if(hover)c.lineTo(hover.x*k,hover.y*k);c.stroke();
    for(j=0;j<pen.pts.length;j+=2){c.beginPath();c.arc(pen.pts[j]*k,pen.pts[j+1]*k,j?4.5:7,0,Math.PI*2);c.fillStyle=j?"#ECEEF2":"#FF5A47";c.fill()}
  }
  if(hover&&(tool==="brush"||tool==="eraser")&&!live){
    c.beginPath();c.arc(hover.x*k,hover.y*k,Math.max(2,brush.size*k/2),0,Math.PI*2);
    c.strokeStyle="#0F1115";c.lineWidth=3;c.stroke();c.strokeStyle=tool==="eraser"?"#FF5A47":"#ECEEF2";c.lineWidth=1.5;c.stroke();
  }
}

/* ---------------- Pointer input ---------------- */
function toImg(e){var r=ov.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width*S.W,y:(e.clientY-r.top)/r.height*S.H}}
function hitHandle(p,pt){
  var L=selLayer(),k=K(),rad=(pt==="touch"?22:12)/k,best=null,bd=Infinity;
  handles(L).forEach(function(h){var d=Math.hypot(h.x-p.x,h.y-p.y);var pri=h.kind==="vertex"?.8:1;if(d<rad&&d*pri<bd){bd=d*pri;best=h}});
  return best;
}
function hitLayer(p){
  var tol=6/K();
  for(var i=S.layers.length-1;i>=0;i--){
    var L=S.layers[i];if(!L.visible||(L.type==="shape"&&L.shape==="frame"))continue;
    var B=box(L),q=toLocal(B,p.x,p.y);
    if(Math.abs(q.x)<=B.w/2+tol&&Math.abs(q.y)<=B.h/2+tol)return L;
  }
  return null;
}
var activePtr=null;
ov.addEventListener("pointerdown",function(e){
  if(activePtr!==null&&e.pointerId!==activePtr)return;
  if(e.button>0)return;
  e.preventDefault();activePtr=e.pointerId;try{ov.setPointerCapture(e.pointerId)}catch(_){}
  var p=toImg(e),L=selLayer();hover=p;
  if(tool==="select"){
    var h=hitHandle(p,e.pointerType);
    if(h&&L){drag={kind:h.kind,h:h,p0:p,orig:JSON.parse(JSON.stringify(L)),B0:box(L)};return}
    var hit=hitLayer(p);
    if(hit){if(hit.id!==selId)select(hit.id);L=hit;drag={kind:"move",p0:p,orig:JSON.parse(JSON.stringify(L)),B0:box(L)};return}
    select(null);return;
  }
  if(SHAPES[tool]){drag={kind:"create",p0:p};live={type:"box",x:p.x,y:p.y,w:0,h:0};drawOv();return}
  if(tool==="text"){var T=newText(p.x,p.y);addLayer(T);setTool("select");commit();setTimeout(function(){var ta=document.querySelector('#props [data-k="text"]');if(ta){ta.focus();ta.select()}},30);return}
  if(tool==="brush"||tool==="eraser"){
    var pr=brush.pressure&&e.pointerType==="pen";
    live={type:"stroke",e:tool==="eraser",s:brush.size,pr:pr,p:[p.x,p.y,pr?(e.pressure||.5):1],sx:p.x,sy:p.y};
    drag={kind:"stroke"};drawOv();return;
  }
  if(tool==="lasso"){live={type:"lasso",p:[p.x,p.y]};drag={kind:"lasso"};return}
  if(tool==="pen"){
    if(!pen)pen={pts:[]};
    var k=K(),n=pen.pts.length;
    if(n>=6&&Math.hypot(pen.pts[0]-p.x,pen.pts[1]-p.y)<(e.pointerType==="touch"?22:12)/k){finishPen();return}
    if(n>=2&&Math.hypot(pen.pts[n-2]-p.x,pen.pts[n-1]-p.y)<3/k)return;
    pen.pts.push(p.x,p.y);updatePenBar();drawOv();
  }
});
ov.addEventListener("pointermove",function(e){
  if(activePtr!==null&&e.pointerId!==activePtr)return;
  var p=toImg(e);hover=p;
  if(!drag){if(tool==="brush"||tool==="eraser"||tool==="pen")drawOv();updateCursor(p,e.pointerType);return}
  e.preventDefault();
  var L=selLayer();
  if(drag.kind==="stroke"){
    var evs=e.getCoalescedEvents?e.getCoalescedEvents():[e];if(!evs.length)evs=[e];
    var sm=brush.smooth/100*.9;
    evs.forEach(function(ev){var q=toImg(ev);live.sx+=(q.x-live.sx)*(1-sm);live.sy+=(q.y-live.sy)*(1-sm);
      var n=live.p.length;if(Math.hypot(live.p[n-3]-live.sx,live.p[n-2]-live.sy)<.6/K())return;
      live.p.push(live.sx,live.sy,live.pr?(ev.pressure||.5):1)});
    drawOv();return;
  }
  if(drag.kind==="lasso"){var n2=live.p.length;if(Math.hypot(live.p[n2-2]-p.x,live.p[n2-1]-p.y)>2/K())live.p.push(p.x,p.y);drawOv();return}
  if(drag.kind==="create"){
    var x0=drag.p0.x,y0=drag.p0.y,dx=p.x-x0,dy=p.y-y0;
    if(e.shiftKey){var m=Math.max(Math.abs(dx),Math.abs(dy));dx=m*(dx<0?-1:1);dy=m*(dy<0?-1:1)}
    if(e.altKey)live={type:"box",x:x0-Math.abs(dx),y:y0-Math.abs(dy),w:Math.abs(dx)*2,h:Math.abs(dy)*2};
    else live={type:"box",x:Math.min(x0,x0+dx),y:Math.min(y0,y0+dy),w:Math.abs(dx),h:Math.abs(dy)};
    drawOv();return;
  }
  if(!L)return;
  if(drag.kind==="move")doMove(L,p,e.shiftKey);
  else if(drag.kind==="scale")doScale(L,p,e.shiftKey);
  else if(drag.kind==="rot")doRot(L,p,e.shiftKey);
  else if(drag.kind==="vertex"){L.pts[drag.h.i]=p.x;L.pts[drag.h.i+1]=p.y}
  syncProps();requestRender();
});
function endPtr(e){
  if(e.pointerId!==activePtr)return;
  activePtr=null;guides=null;
  if(!drag){drawOv();return}
  var d=drag;drag=null;
  if(d.kind==="stroke"&&live){
    var st={p:live.p.map(function(v){return Math.round(v*100)/100}),s:live.s,e:live.e,pr:live.pr};
    var L=selLayer();
    if(!L||L.type!=="brush"){
      if(st.e){
        // Erasing on a non-brush layer: make a subtract layer so the eraser still cuts the mask
        L=newBrush("Eraser");L.mode="sub";st.e=false;addLayer(L);
      }else{L=newBrush();addLayer(L)}
    }
    L.strokes.push(st);live=null;renderLayers();buildProps();commit();requestRender();return;
  }
  if(d.kind==="lasso"&&live){
    var pts=simplify(live.p,.8/K());live=null;
    if(pts.length>=6){addLayer(newPath(pts.map(function(v){return Math.round(v*10)/10}),true,false));commit()}
    requestRender();return;
  }
  if(d.kind==="create"){
    var b=live;live=null;var k=K(),T;
    if(!b||b.w*k<6||b.h*k<6){var sz=Math.min(S.W,S.H)/3;T=newShape(tool,d.p0.x,d.p0.y,sz,sz)}
    else T=newShape(tool,b.x+b.w/2,b.y+b.h/2,b.w,b.h);
    if(tool==="poly")T.sides=6;
    addLayer(T);setTool("select");commit();return;
  }
  commit();drawOv();
}
ov.addEventListener("pointerup",endPtr);
ov.addEventListener("pointercancel",function(e){if(e.pointerId===activePtr){live=null;if(drag&&drag.orig){var L=selLayer();if(L)Object.assign(L,drag.orig)}drag=null;activePtr=null;requestRender()}});
ov.addEventListener("pointerleave",function(){if(!drag){hover=null;drawOv()}});
ov.addEventListener("dblclick",function(){if(tool==="pen"&&pen&&pen.pts.length>=6)finishPen()});
function updateCursor(p,pt){
  if(tool!=="select"){ov.style.cursor=(tool==="brush"||tool==="eraser")?"none":"crosshair";return}
  var h=hitHandle(p,pt);
  if(h)ov.style.cursor=h.kind==="rot"?"grab":h.kind==="vertex"?"move":"nwse-resize";
  else ov.style.cursor=hitLayer(p)?"move":"default";
}

/* Path simplification (Ramer–Douglas–Peucker) for freehand shapes */
function simplify(p,eps){
  var n=p.length/2;if(n<3)return p.slice();
  var keep=new Uint8Array(n);keep[0]=keep[n-1]=1;var st=[[0,n-1]];
  while(st.length){var s=st.pop(),a=s[0],b=s[1],ax=p[a*2],ay=p[a*2+1],bx=p[b*2],by=p[b*2+1],dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy)||1,md=0,mi=-1;
    for(var i=a+1;i<b;i++){var d=Math.abs((p[i*2]-ax)*dy-(p[i*2+1]-ay)*dx)/len;if(d>md){md=d;mi=i}}
    if(md>eps&&mi>0){keep[mi]=1;st.push([a,mi],[mi,b])}}
  var o=[];for(var j=0;j<n;j++)if(keep[j])o.push(p[j*2],p[j*2+1]);return o;
}

/* Transforms */
function mapPoints(L,orig,fn,sizeK){
  if(L.type==="path"){var o=orig.pts,n=[];for(var i=0;i<o.length;i+=2){var q=fn(o[i],o[i+1]);n.push(q[0],q[1])}L.pts=n;if(sizeK&&orig.stroke)L.stroke=orig.stroke*sizeK}
  else if(L.type==="brush"){L.strokes=orig.strokes.map(function(st){var n=[];for(var i=0;i<st.p.length;i+=3){var q=fn(st.p[i],st.p[i+1]);n.push(q[0],q[1],st.p[i+2])}return {p:n,s:sizeK?Math.max(.5,st.s*sizeK):st.s,e:st.e,pr:st.pr}})}
}
function doMove(L,p,shift){
  var dx=p.x-drag.p0.x,dy=p.y-drag.p0.y,o=drag.orig,B=drag.B0,k=K(),snap=7/k;
  if(shift){if(Math.abs(dx)>Math.abs(dy))dy=0;else dx=0}
  guides={};
  var ncx=B.cx+dx,ncy=B.cy+dy;
  if(Math.abs(ncx-S.W/2)<snap){dx+=S.W/2-ncx;guides.x=1}
  if(Math.abs(ncy-S.H/2)<snap){dy+=S.H/2-ncy;guides.y=1}
  if(L.type==="shape"||L.type==="text"){L.cx=Math.round((o.cx+dx)*10)/10;L.cy=Math.round((o.cy+dy)*10)/10}
  else mapPoints(L,o,function(x,y){return [x+dx,y+dy]});
}
function doScale(L,p,shift){
  var o=drag.orig,B=drag.B0,h=drag.h,hx=h.hx,hy=h.hy;
  if(L.type==="shape"){
    var r=B.rot*D2R,cs=Math.cos(r),sn=Math.sin(r),A=toWorld(B,-hx*B.w/2,-hy*B.h/2);
    var dx=p.x-A.x,dy=p.y-A.y,lx=dx*cs+dy*sn,ly=-dx*sn+dy*cs;
    var nw=hx?Math.max(1,lx*hx):B.w,nh=hy?Math.max(1,ly*hy):B.h;
    if(shift&&hx&&hy){var m=Math.max(nw/B.w,nh/B.h);nw=B.w*m;nh=B.h*m}
    var ox=hx*nw/2,oy=hy*nh/2;
    L.w=Math.round(nw*10)/10;L.h=Math.round(nh*10)/10;L.cx=A.x+ox*cs-oy*sn;L.cy=A.y+ox*sn+oy*cs;
  }else if(L.type==="text"){
    var A2=toWorld(B,-hx*B.w/2,-hy*B.h/2),d0=Math.hypot(drag.p0.x-A2.x,drag.p0.y-A2.y)||1,ratio=Math.max(.02,Math.hypot(p.x-A2.x,p.y-A2.y)/d0);
    L.size=Math.max(2,Math.round(o.size*ratio*10)/10);var rr=L.size/o.size;
    L.cx=A2.x+(o.cx-A2.x)*rr;L.cy=A2.y+(o.cy-A2.y)*rr;
  }else{
    var ax=B.cx-hx*B.w/2,ay=B.cy-hy*B.h/2;
    var sx=hx?(p.x-ax)/((drag.p0.x-ax)||1):1,sy=hy?(p.y-ay)/((drag.p0.y-ay)||1):1;
    if(shift&&hx&&hy){var u=(Math.abs(sx)+Math.abs(sy))/2;sx=u*(sx<0?-1:1);sy=u*(sy<0?-1:1)}
    mapPoints(L,o,function(x,y){return [ax+(x-ax)*sx,ay+(y-ay)*sy]},Math.sqrt(Math.abs(sx*sy)));
  }
}
function doRot(L,p,shift){
  var B=drag.B0,o=drag.orig;
  var a=(Math.atan2(p.y-B.cy,p.x-B.cx)-Math.atan2(drag.p0.y-B.cy,drag.p0.x-B.cx))*R2D;
  if(L.type==="shape"||L.type==="text"){
    var r=o.rot+a;if(shift)r=Math.round(r/15)*15;r=((r+180)%360+360)%360-180;L.rot=Math.round(r*10)/10;
  }else{
    if(shift)a=Math.round(a/15)*15;var t=a*D2R,c=Math.cos(t),s=Math.sin(t);
    mapPoints(L,o,function(x,y){var dx=x-B.cx,dy=y-B.cy;return [B.cx+dx*c-dy*s,B.cy+dx*s+dy*c]});
  }
}
function finishPen(){
  if(pen&&pen.pts.length>=6){addLayer(newPath(pen.pts.map(function(v){return Math.round(v*10)/10}),false,true));commit()}
  pen=null;updatePenBar();setTool("select");
}
function cancelPen(){pen=null;updatePenBar();drawOv()}
function updatePenBar(){$("penbar").hidden=!(tool==="pen"&&pen&&pen.pts.length>=2);$("penDone").disabled=!(pen&&pen.pts.length>=6)}
$("penDone").addEventListener("click",finishPen);
$("penCancel").addEventListener("click",cancelPen);

/* ---------------- Tools UI ---------------- */
var TOPTS={
  select:"<span>Drag a layer to move it. Square handles resize, the round handle rotates. Hold Shift to keep proportions or snap angles. Arrow keys nudge.</span>",
  shape:"<span>Drag on the canvas to draw. Hold Shift for equal sides, Alt to draw from the centre. Tap once for a default size.</span>",
  text:"<span>Tap the canvas where the text should go, then type in Layer settings.</span>",
  lasso:"<span>Draw around an area with your finger or mouse. It closes and fills when you let go.</span>",
  pen:"<span>Tap to place points. Tap the first point, double-click or press Finish to close the shape. Drag points afterwards to adjust.</span>"
};
function renderTopts(){
  var el=$("topts");
  if(tool==="brush"||tool==="eraser"){
    var mx=Math.max(200,Math.round(Math.max(S.W,S.H)/2));
    el.innerHTML='<div class="sl" title="Brush size in canvas pixels"><span class="lbl mono" style="flex:none">Size</span><input type="range" id="bSize" min="1" max="'+mx+'" value="'+Math.min(brush.size,mx)+'" aria-label="Brush size"><input class="inp mono" id="bSizeN" type="number" min="1" max="'+MAXDIM+'" value="'+brush.size+'" aria-label="Brush size in pixels"></div>'+
      '<div class="sl" title="Steadies the line"><span class="lbl mono" style="flex:none">Smoothing</span><input type="range" id="bSmooth" min="0" max="95" value="'+brush.smooth+'" aria-label="Smoothing"></div>'+
      '<label class="chk"><input type="checkbox" id="bPr"'+(brush.pressure?" checked":"")+'> Pen pressure</label>'+
      '<span>'+(tool==="eraser"?"Erases from the selected brush layer, or cuts through everything as a new layer.":"Softness comes from the layer's Feather setting.")+'</span>';
    var sz=$("bSize"),szn=$("bSizeN");
    sz.oninput=function(){brush.size=+sz.value;szn.value=sz.value;drawOv()};
    szn.oninput=function(){var v=clamp(+szn.value||1,1,MAXDIM);brush.size=v;sz.value=v;drawOv()};
    $("bSmooth").oninput=function(){brush.smooth=+this.value};
    $("bPr").onchange=function(){brush.pressure=this.checked};
  }else el.innerHTML=TOPTS[SHAPES[tool]?"shape":tool]||"";
}
function setTool(t){
  if(t!=="pen"&&pen)cancelPen();
  tool=t;
  document.querySelectorAll("#toolbar [data-tool]").forEach(function(b){b.setAttribute("aria-pressed",b.dataset.tool===t?"true":"false")});
  ov.style.cursor=t==="select"?"default":(t==="brush"||t==="eraser")?"none":"crosshair";
  renderTopts();updatePenBar();drawOv();
}
document.querySelectorAll("#toolbar [data-tool]").forEach(function(b){b.addEventListener("click",function(){setTool(b.dataset.tool)})});

/* Quick presets */
function quick(k){
  var W=S.W,H=S.H,m=Math.min(W,H),L;
  function frame(name){var f=newShape("frame",W/2,H/2,W,H);f.name=nextName(name);return f}
  switch(k){
  case "gradL":L=frame("Gradient");L.fill={type:"linear",a:100,b:0,angle:0,start:0,end:100,curve:"linear"};break;
  case "vignette":L=frame("Vignette");L.fill={type:"radial",a:100,b:0,angle:0,start:55,end:100,curve:"smooth"};break;
  case "blendL":case "blendR":case "blendT":case "blendB":
    L=frame("Edge blend");var ang={blendL:0,blendR:180,blendT:90,blendB:270}[k];
    L.fill={type:"linear",a:0,b:100,angle:ang,start:0,end:15,curve:"blend"};break;
  case "corners":L=newShape("rect",W/2,H/2,W,H);L.name=nextName("Rounded corners");L.radius=Math.round(m*.06);break;
  case "spot":L=newShape("ellipse",W/2,H/2,m*.6,m*.6);L.name=nextName("Spotlight");L.feather=Math.round(m*.15);L.fcurve="smooth";break;
  case "border":L=newShape("rect",W/2,H/2,W,H);L.name=nextName("Feathered border");L.feather=Math.round(m*.08);L.fdir="inside";L.fcurve="smooth";break;
  }
  // Fades and blends shape whatever is already there, so they multiply onto existing layers
  if(L&&S.layers.length&&(k==="vignette"||k.indexOf("blend")===0||k==="border"))L.mode="int";
  if(L){addLayer(L);commit()}
}
$("quick").addEventListener("change",function(){quick(this.value);this.value=""});

/* ---------------- Layers list ---------------- */
var IC={
  eye:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeoff:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.5 6.6C3.8 8.3 2 12 2 12s4 7 10 7c1.7 0 3.2-.5 4.5-1.2"/></svg>',
  up:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
  down:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  dup:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  del:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>'
};
function renderLayers(){
  var ul=$("layers"),n=S.layers.length;
  $("roLayers").textContent=n;
  if(!n){ul.innerHTML='<li class="empty">No layers yet. Pick a tool and draw on the canvas, or add a preset.</li>';return}
  var h="";
  for(var i=n-1;i>=0;i--){
    var L=S.layers[i];
    h+='<li class="lyr'+(L.id===selId?" sel":"")+(L.visible?"":" off")+'" data-id="'+L.id+'">'+
      '<button type="button" class="ib" data-act="vis" aria-label="'+(L.visible?"Hide":"Show")+' '+esc(L.name)+'" title="'+(L.visible?"Hide":"Show")+'">'+(L.visible?IC.eye:IC.eyeoff)+'</button>'+
      '<button type="button" class="nm" data-act="sel">'+esc(L.name)+'</button>'+
      (L.mode!=="add"?'<span class="mtag m-'+L.mode+'">'+MODES[L.mode]+'</span>':'')+
      '<button type="button" class="ib" data-act="up" aria-label="Move up" title="Move up"'+(i===n-1?" disabled":"")+'>'+IC.up+'</button>'+
      '<button type="button" class="ib" data-act="down" aria-label="Move down" title="Move down"'+(i===0?" disabled":"")+'>'+IC.down+'</button>'+
      '<button type="button" class="ib" data-act="dup" aria-label="Duplicate" title="Duplicate">'+IC.dup+'</button>'+
      '<button type="button" class="ib" data-act="del" aria-label="Delete" title="Delete">'+IC.del+'</button></li>';
  }
  ul.innerHTML=h;
}
$("layers").addEventListener("click",function(e){
  var b=e.target.closest("[data-act]");if(!b)return;
  var li=b.closest("[data-id]"),id=+li.dataset.id,L=S.layers.filter(function(l){return l.id===id})[0];if(!L)return;
  var i=idx(L),act=b.dataset.act;
  if(act==="sel"){select(id);if(tool!=="select"&&!(tool==="brush"&&L.type==="brush"))setTool("select");return}
  if(act==="vis"){L.visible=!L.visible}
  else if(act==="up"&&i<S.layers.length-1){S.layers.splice(i,1);S.layers.splice(i+1,0,L)}
  else if(act==="down"&&i>0){S.layers.splice(i,1);S.layers.splice(i-1,0,L)}
  else if(act==="dup")duplicate(L);
  else if(act==="del")removeLayer(L);
  renderLayers();buildProps();commit();requestRender();
});
function addLayer(L){S.layers.push(L);ensureFont(L);selId=L.id;renderLayers();buildProps();requestRender()}
function removeLayer(L){var i=idx(L);if(i<0)return;S.layers.splice(i,1);if(selId===L.id){var nx=S.layers[Math.min(i,S.layers.length-1)];selId=nx?nx.id:null}renderLayers();buildProps();requestRender()}
function duplicate(L){
  var c=JSON.parse(JSON.stringify(L));c.id=uid++;c.name=L.name+" copy";
  var off=Math.round(Math.min(S.W,S.H)*.02);
  if(c.type==="shape"&&c.shape!=="frame"||c.type==="text"){c.cx+=off;c.cy+=off}
  else if(c.type!=="shape")mapPoints(c,JSON.parse(JSON.stringify(c)),function(x,y){return [x+off,y+off]});
  S.layers.splice(idx(L)+1,0,c);selId=c.id;renderLayers();buildProps();requestRender();
}
function select(id){selId=id;renderLayers();buildProps();drawOv()}

/* ---------------- Properties ---------------- */
function getK(o,k){return k.split(".").reduce(function(a,b){return a==null?a:a[b]},o)}
function setK(o,k,v){var ks=k.split("."),last=ks.pop(),t=ks.reduce(function(a,b){return a[b]},o);t[last]=v}
function f2(v){return Math.round(v*100)/100}
function F_num(k,label,min,max,step,L){return '<div class="pf"><label class="lbl mono">'+label+'</label><input class="inp mono" type="number" data-k="'+k+'" data-t="n" min="'+min+'" max="'+max+'" step="'+(step||1)+'" value="'+f2(getK(L,k))+'"></div>'}
function F_sl(k,label,min,max,step,L,unit){var v=getK(L,k);return '<div class="pf"><span class="lbl mono">'+label+(unit?' ('+unit+')':'')+'</span><div class="sl"><input type="range" data-k="'+k+'" data-t="n" min="'+min+'" max="'+max+'" step="'+(step||1)+'" value="'+v+'" aria-label="'+label+'"><input class="inp mono" type="number" data-k="'+k+'" data-t="n" min="'+min+'" step="'+(step||1)+'" value="'+f2(v)+'" aria-label="'+label+' value"></div></div>'}
function F_sel(k,label,opts,L){var v=String(getK(L,k));return '<div class="pf"><label class="lbl mono">'+label+'</label><select class="inp" data-k="'+k+'" data-t="'+(typeof getK(L,k)==="number"?"n":"s")+'">'+opts.map(function(o){return '<option value="'+esc(o[0])+'"'+(String(o[0])===v?" selected":"")+'>'+esc(o[1])+'</option>'}).join("")+'</select></div>'}
function F_seg(k,label,opts,L){var v=getK(L,k);return '<div class="pf"><span class="lbl mono">'+label+'</span><div class="seg sm" role="group" aria-label="'+label+'">'+opts.map(function(o){return '<button type="button" data-k="'+k+'" data-v="'+o[0]+'" aria-pressed="'+(o[0]===v)+'">'+o[1]+'</button>'}).join("")+'</div></div>'}
function F_chk(k,label,L){return '<label class="chk"><input type="checkbox" data-k="'+k+'" data-t="b"'+(getK(L,k)?" checked":"")+'> '+label+'</label>'}
var curveOpts=Object.keys(CURVES).map(function(k){return [k,CURVES[k][0]]});
function fontSelect(L){
  var g={s:"On most computers",g:"Web fonts",u:"Your uploaded fonts"},h='<div class="pf"><label class="lbl mono">Font</label><select class="inp" data-k="font" data-t="s">';
  ["s","g","u"].forEach(function(src){var list=FONTS.filter(function(f){return f[1]===src});if(!list.length)return;
    h+='<optgroup label="'+g[src]+'">'+list.map(function(f){return '<option value="'+esc(f[0])+'"'+(f[0]===L.font?" selected":"")+'>'+esc(f[0])+'</option>'}).join("")+'</optgroup>'});
  if(!fontInfo(L.font))h+='<option value="'+esc(L.font)+'" selected>'+esc(L.font)+' (not loaded)</option>';
  return h+'</select></div>';
}
function buildProps(){
  var L=selLayer(),el=$("props"),mx=Math.max(S.W,S.H);
  if(!L){$("propsTitle").textContent="Layer settings";el.innerHTML='<p class="hint">Select a layer to change its shape, edges and fill.</p>';return}
  $("propsTitle").textContent=L.name;
  var h='<div class="pf"><label class="lbl mono">Name</label><input class="inp" type="text" data-k="name" data-t="s" value="'+esc(L.name)+'" style="font-family:Inter,system-ui,sans-serif"></div>';
  h+=F_seg("mode","Combine",[["add","Add"],["sub","Subtract"],["int","Intersect"]],L);
  h+=F_sl("opacity","Opacity",0,100,1,L,"%");
  h+=F_chk("invert","Invert this layer",L);

  if(L.type==="shape"){
    h+='<div class="sub-h">Shape</div>';
    h+=F_sel("shape","Type",Object.keys(SHAPES).map(function(k){return [k,SHAPES[k]]}),L);
    if(L.shape!=="frame"){
      h+='<div class="prow">'+F_num("cx","Centre X",-mx,mx*2,1,L)+F_num("cy","Centre Y",-mx,mx*2,1,L)+F_num("w","Width",1,mx*4,1,L)+F_num("h","Height",1,mx*4,1,L)+'</div>';
      h+=F_sl("rot","Rotation",-180,180,1,L,"°");
      if(L.shape==="rect")h+=F_sl("radius","Corner radius",0,Math.round(Math.min(L.w,L.h)/2)||1,1,L,"px");
      if(L.shape==="poly")h+=F_sl("sides","Sides",3,24,1,L);
      if(L.shape==="star")h+=F_sl("points","Points",3,24,1,L)+F_sl("inner","Inner size",5,95,1,L,"%");
      if(L.shape==="ring")h+=F_sl("inner","Hole size",1,98,1,L,"%");
      h+=F_sl("stroke","Outline only",0,Math.round(Math.min(L.w,L.h)/2)||1,1,L,"px, 0 = filled");
      h+='<div class="actions"><button type="button" class="btn2" data-do="fit">Fill canvas</button><button type="button" class="btn2" data-do="centre">Centre</button><button type="button" class="btn2" data-do="square">Equal sides</button></div>';
    }
  }else if(L.type==="text"){
    h+='<div class="sub-h">Text</div>';
    h+='<div class="pf"><label class="lbl mono">Text</label><textarea class="inp" data-k="text" data-t="s" rows="2">'+esc(L.text)+'</textarea></div>';
    h+=fontSelect(L);
    var fi=fontInfo(L.font),ws=fi?fi[2]:[400,700];
    h+='<div class="prow">'+F_sel("weight","Weight",ws.map(function(w){return [w,WNAMES[w]||w]}),L)+'<div class="pf"><span class="lbl mono">Style</span>'+F_chk("italic","Italic",L)+'</div></div>';
    h+='<div class="actions"><span class="btn2 file-btn">Upload a font<input type="file" id="fontFile" accept=".ttf,.otf,.woff,.woff2,font/*" aria-label="Upload a font file"></span></div>';
    h+=F_sl("size","Size",4,Math.round(mx/2),1,L,"px");
    h+='<div class="prow">'+F_num("spacing","Letter spacing",-200,2000,1,L)+F_num("lh","Line height",.5,4,.05,L)+'</div>';
    h+=F_seg("align","Align",[["left","Left"],["center","Centre"],["right","Right"]],L);
    h+='<div class="prow">'+F_num("cx","Centre X",-mx,mx*2,1,L)+F_num("cy","Centre Y",-mx,mx*2,1,L)+'</div>';
    h+=F_sl("rot","Rotation",-180,180,1,L,"°");
    h+=F_sl("stroke","Outline only",0,Math.max(10,Math.round(L.size/4)),.5,L,"px, 0 = filled");
    h+='<div class="actions"><button type="button" class="btn2" data-do="centre">Centre</button></div>';
  }else if(L.type==="path"){
    h+='<div class="sub-h">'+(L.pen?"Pen shape":"Freehand shape")+'</div>';
    h+=F_chk("smooth","Smooth curves through points",L);
    h+=F_sl("stroke","Outline only",0,200,1,L,"px, 0 = filled");
    h+='<p class="hint">'+(L.pts.length/2)+' points.'+(L.pen?' Drag the round points on the canvas to reshape.':'')+'</p>';
  }else if(L.type==="brush"){
    h+='<div class="sub-h">Brush strokes</div><p class="hint">'+L.strokes.length+' stroke'+(L.strokes.length===1?"":"s")+'. With this layer selected, the Brush adds to it and the Eraser removes from it.</p>';
    h+='<div class="actions"><button type="button" class="btn2" data-do="undoStroke"'+(L.strokes.length?"":" disabled")+'>Remove last stroke</button><button type="button" class="btn2" data-do="paint">Keep painting</button></div>';
  }

  h+='<div class="sub-h">Edge</div>';
  h+=F_sl("feather","Feather",0,Math.round(Math.min(S.W,S.H)/2),1,L,"px");
  h+=F_seg("fdir","Feather direction",[["center","Centred"],["inside","Inside"],["outside","Outside"]],L);
  h+=F_sel("fcurve","Edge falloff",curveOpts,L);

  h+='<div class="sub-h">Fill</div>';
  h+=F_seg("fill.type","Fill",[["solid","Solid"],["linear","Linear fade"],["radial","Radial fade"]],L);
  if(L.fill.type!=="solid"){
    h+='<div class="prow">'+F_num("fill.a",L.fill.type==="radial"?"Centre opacity %":"Start opacity %",0,100,1,L)+F_num("fill.b",L.fill.type==="radial"?"Edge opacity %":"End opacity %",0,100,1,L)+'</div>';
    if(L.fill.type==="linear")h+=F_sl("fill.angle","Direction",-180,180,1,L,"°");
    h+=F_sl("fill.start","Fade starts at",0,100,1,L,"%")+F_sl("fill.end","Fade ends at",0,100,1,L,"%");
    h+=F_sel("fill.curve","Fade curve",curveOpts,L);
    h+='<canvas class="curve" id="curvePv" width="600" height="112" aria-hidden="true"></canvas>';
    h+='<div class="actions"><button type="button" class="btn2" data-do="swap">Swap start and end</button></div>';
  }
  el.innerHTML=h;
  var ff=$("fontFile");if(ff)ff.addEventListener("change",uploadFont);
  drawCurve();
}
function drawCurve(){
  var c=$("curvePv"),L=selLayer();if(!c||!L)return;
  var x=c.getContext("2d"),W=c.width,H=c.height,f=L.fill,fn=curveFn(f.curve),pad=8;
  x.clearRect(0,0,W,H);
  var g=x.createLinearGradient(0,0,W,0),s0=clamp(f.start/100,0,.999),s1=clamp(Math.max(f.end/100,s0+.001),0,1);
  for(var i=0;i<=24;i++){var t=i/24,v=clamp(f.a/100+(f.b-f.a)/100*fn(t),0,1)*255|0;g.addColorStop(s0+(s1-s0)*t,"rgb("+v+","+v+","+v+")")}
  x.fillStyle=g;x.fillRect(0,0,W,H);
  x.strokeStyle="#FF5A47";x.lineWidth=3;x.beginPath();
  for(i=0;i<=100;i++){var u=i/100,tt=clamp((u-s0)/(s1-s0),0,1),vv=f.a/100+(f.b-f.a)/100*fn(tt);x[i?"lineTo":"moveTo"](u*W,pad+(1-vv)*(H-pad*2))}
  x.stroke();
}
function coerce(el){var t=el.dataset.t;if(t==="b")return el.checked;if(t==="n"){var v=parseFloat(el.value);return isNaN(v)?null:v}return el.value}
var REBUILD={shape:1,"fill.type":1,font:1,mode:1,name:0};
$("props").addEventListener("input",function(e){
  var el=e.target,k=el.dataset&&el.dataset.k,L=selLayer();if(!k||!L)return;
  var v=coerce(el);if(v===null)return;
  if(k==="name"){L.name=v;$("propsTitle").textContent=v;renderLayers();return}
  setK(L,k,v);
  if(k==="fill.start"&&L.fill.end<v){L.fill.end=v}
  if(k==="fill.end"&&L.fill.start>v){L.fill.start=v}
  // keep slider and number in step
  document.querySelectorAll('#props [data-k="'+k+'"]').forEach(function(o){if(o!==el&&o.type!=="checkbox")o.value=f2(v)});
  if(k==="text"||k==="font"||k==="weight"||k==="italic")ensureFont(L);
  if(REBUILD[k]){if(k==="shape")fixShape(L);buildProps();renderLayers()}
  if(k.indexOf("fill.")===0)drawCurve();
  if(k==="fill.start"||k==="fill.end")syncProps();
  requestRender();
});
$("props").addEventListener("change",function(e){if(e.target.dataset&&e.target.dataset.k)commit()});
$("props").addEventListener("click",function(e){
  var b=e.target.closest("button");if(!b)return;var L=selLayer();if(!L)return;
  if(b.dataset.k&&b.dataset.v!==undefined){
    setK(L,b.dataset.k,b.dataset.v);
    if(b.dataset.k==="fill.type"&&b.dataset.v!=="solid"&&L.fill.a===L.fill.b){L.fill.a=100;L.fill.b=0}
    buildProps();renderLayers();commit();requestRender();return;
  }
  var d=b.dataset.do;if(!d)return;
  if(d==="fit"){L.cx=S.W/2;L.cy=S.H/2;L.w=S.W;L.h=S.H;L.rot=0}
  else if(d==="centre"){L.cx=S.W/2;L.cy=S.H/2}
  else if(d==="square"){var m=Math.min(L.w,L.h);L.w=L.h=m}
  else if(d==="swap"){var t=L.fill.a;L.fill.a=L.fill.b;L.fill.b=t}
  else if(d==="undoStroke"){L.strokes.pop()}
  else if(d==="paint"){setTool("brush");return}
  buildProps();commit();requestRender();
});
function fixShape(L){if(L.shape==="frame"){L.rot=0}else if(!L.w||!L.h){L.w=L.w||S.W/3;L.h=L.h||S.H/3}}
function syncProps(){
  var L=selLayer();if(!L)return;
  document.querySelectorAll("#props [data-k]").forEach(function(el){
    if(el===document.activeElement||el.tagName==="BUTTON"||el.type==="checkbox")return;
    var v=getK(L,el.dataset.k);if(typeof v==="number")el.value=f2(v);
  });
}
function uploadFont(e){
  var f=e.target.files&&e.target.files[0];if(!f)return;
  var name=f.name.replace(/\.[^.]+$/,"").replace(/[^\w\s-]/g," ").trim()||"Custom font";
  f.arrayBuffer().then(function(buf){var face=new FontFace(name,buf);return face.load()}).then(function(face){
    document.fonts.add(face);if(!fontInfo(name))FONTS.push([name,"u",[400]]);
    var L=selLayer();if(L&&L.type==="text"){L.font=name;L.weight=400}
    fontsV++;buildProps();commit();requestRender();
  }).catch(function(){status("That font file couldn't be read. Try a .ttf, .otf or .woff file.","bad")});
}

/* ---------------- Canvas size ---------------- */
var cvPreset=$("cvPreset"),cvW=$("cvW"),cvH=$("cvH");
cvPreset.innerHTML=PRESETS.map(function(p,i){return '<option value="'+i+'">'+p[0]+'</option>'}).join("")+'<option value="c">Custom</option>';
function gcd(a,b){return b?gcd(b,a%b):a}
function ratioName(w,h){var g=gcd(w,h),a=w/g,b=h/g;if(a>50||b>50)return (w/h).toFixed(3)+":1";return a+":"+b}
function syncCanvasInputs(){
  cvW.value=S.W;cvH.value=S.H;
  var i=PRESETS.findIndex(function(p){return p[1]===S.W&&p[2]===S.H});cvPreset.value=i<0?"c":String(i);
  $("roSize").textContent=S.W+" × "+S.H;$("roRatio").textContent=ratioName(S.W,S.H);
  var mp=S.W*S.H/1e6;$("roPx").textContent=mp.toFixed(2)+" MP";
  document.querySelectorAll("#baseSeg button").forEach(function(b){b.setAttribute("aria-pressed",String(+b.dataset.v===S.base))});
  $("invert").checked=S.invert;
  var nm=$("exName");if(/^mask_\d+x\d+$/.test(nm.value))nm.value="mask_"+S.W+"x"+S.H;
}
function applySize(w,h){
  var err=$("cvErr");
  if(!(w>=16&&h>=16&&w<=MAXDIM&&h<=MAXDIM)){err.textContent="Use a size between 16 and "+MAXDIM+" pixels on each side.";return false}
  err.textContent=w*h>16777216?"Large canvas: exporting may fail on phones and tablets, which limit images to about 16.7 million pixels.":"";
  if(w===S.W&&h===S.H)return true;
  if($("cvScale").checked&&S.layers.length){
    var sx=w/S.W,sy=h/S.H,sm=Math.min(sx,sy);
    S.layers.forEach(function(L){
      L.feather*=sm;
      if(L.type==="shape"){L.cx*=sx;L.cy*=sy;L.w*=sx;L.h*=sy;L.radius*=sm;L.stroke*=sm}
      else if(L.type==="text"){L.cx*=sx;L.cy*=sy;L.size*=sm;L.spacing*=sm;L.stroke*=sm}
      else mapPoints(L,JSON.parse(JSON.stringify(L)),function(x,y){return [x*sx,y*sy]},sm);
    });
  }
  S.W=w;S.H=h;syncCanvasInputs();layout();buildProps();renderTopts();commit();return true;
}
cvPreset.addEventListener("change",function(){if(cvPreset.value==="c"){cvW.focus();return}var p=PRESETS[+cvPreset.value];applySize(p[1],p[2])});
function sizeFromInputs(){var w=parseInt(cvW.value,10),h=parseInt(cvH.value,10);cvW.classList.toggle("bad",!(w>=16&&w<=MAXDIM));cvH.classList.toggle("bad",!(h>=16&&h<=MAXDIM));if(applySize(w,h)===false)return}
[cvW,cvH].forEach(function(el){el.addEventListener("change",sizeFromInputs);el.addEventListener("keydown",function(e){if(e.key==="Enter")sizeFromInputs()})});
document.querySelectorAll("#baseSeg button").forEach(function(b){b.addEventListener("click",function(){S.base=+b.dataset.v;syncCanvasInputs();commit();requestRender()})});
$("invert").addEventListener("change",function(){S.invert=this.checked;commit();requestRender()});
document.querySelectorAll("#viewSeg button").forEach(function(b){b.addEventListener("click",function(){view=b.dataset.v;document.querySelectorAll("#viewSeg button").forEach(function(x){x.setAttribute("aria-pressed",String(x===b))});requestRender()})});

/* Reference image */
$("refFile").addEventListener("change",function(){
  var f=this.files&&this.files[0];if(!f)return;var img=new Image();
  img.onload=function(){refImg=img;$("refClear").hidden=false;view="overlay";document.querySelectorAll("#viewSeg button").forEach(function(x){x.setAttribute("aria-pressed",String(x.dataset.v==="overlay"))});requestRender()};
  img.src=URL.createObjectURL(f);
});
$("refClear").addEventListener("click",function(){refImg=null;this.hidden=true;$("refFile").value="";requestRender()});
["refFit","tintCol"].forEach(function(id){$(id).addEventListener("change",requestRender)});
$("tintOp").addEventListener("input",function(){$("tintOpV").textContent=this.value+"%";requestRender()});

/* ---------------- History and saving ---------------- */
var hist=[],hi=-1;
function snap(){return JSON.stringify({v:1,W:S.W,H:S.H,base:S.base,invert:S.invert,layers:S.layers,uid:uid})}
function commit(){
  var s=snap();if(hist[hi]===s)return;
  hist=hist.slice(0,hi+1);hist.push(s);if(hist.length>80)hist.shift();hi=hist.length-1;
  try{localStorage.setItem(STORE,s)}catch(_){}
  updUndo();
}
function load(s,keepHistory){
  var o;try{o=JSON.parse(s)}catch(_){return false}
  if(!o||!Array.isArray(o.layers)||!(o.W>=16&&o.H>=16))return false;
  S.W=Math.min(MAXDIM,Math.round(o.W));S.H=Math.min(MAXDIM,Math.round(o.H));S.base=o.base?1:0;S.invert=!!o.invert;S.layers=o.layers;
  uid=Math.max(o.uid||1,S.layers.reduce(function(m,l){return Math.max(m,(l.id||0)+1)},1));
  S.layers.forEach(function(l){if(!l.id)l.id=uid++;if(!l.fill)l.fill=baseLayer("x","").fill;ensureFont(l)});
  if(!selLayer())selId=null;
  syncCanvasInputs();layout();renderLayers();buildProps();renderTopts();
  if(!keepHistory){hist=[];hi=-1;commit()}
  return true;
}
function updUndo(){$("undo").disabled=hi<=0;$("redo").disabled=hi>=hist.length-1}
function undo(){if(hi>0){hi--;load(hist[hi],true);try{localStorage.setItem(STORE,hist[hi])}catch(_){}updUndo()}}
function redo(){if(hi<hist.length-1){hi++;load(hist[hi],true);try{localStorage.setItem(STORE,hist[hi])}catch(_){}updUndo()}}
$("undo").addEventListener("click",undo);$("redo").addEventListener("click",redo);

function status(msg,cls){var s=$("exStatus");s.textContent=msg||"";s.className="status"+(cls?" "+cls:"")}
function fname(ext){return ($("exName").value.trim()||"mask").replace(/[\\/:*?"<>|]+/g,"_")+"."+ext}
function save(blob,name){var a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},4000)}
$("pjSave").addEventListener("click",function(){save(new Blob([snap()],{type:"application/json"}),fname("json").replace(/\.json$/,"")+".mask.json");status("Project saved.","ok")});
$("pjOpen").addEventListener("change",function(){
  var f=this.files&&this.files[0];if(!f)return;var inp=this;
  f.text().then(function(t){if(load(t,true)){commit();status("Project opened.","ok")}else status("That file isn't a mask project.","bad");inp.value=""});
});
$("pjClear").addEventListener("click",function(){S.layers=[];selId=null;renderLayers();buildProps();commit();requestRender();status("Cleared. Undo brings it back.")});

/* ---------------- Export ---------------- */
function buildOutput(fmt){
  var W=S.W,H=S.H,acc=renderAcc(1,W,H,false),al=S.invert?invertAlpha(acc):acc,out=mk(W,H),c=out.getContext("2d");
  if(fmt==="luma"||fmt==="jpg"){c.fillStyle="#000";c.fillRect(0,0,W,H);c.drawImage(al,0,0)}
  else if(fmt==="alpha"){c.drawImage(al,0,0)}
  else{c.fillStyle="#000";c.fillRect(0,0,W,H);c.globalCompositeOperation="destination-out";c.drawImage(al,0,0)}
  return out;
}
function exportBlob(){
  var fmt=$("exFmt").value;$("busy").hidden=false;status("Rendering "+S.W+" × "+S.H+"…");
  return new Promise(function(res,rej){
    setTimeout(function(){
      try{
        var cv=buildOutput(fmt),type=fmt==="jpg"?"image/jpeg":"image/png";
        cv.toBlob(function(b){$("busy").hidden=true;if(b)res({blob:b,name:fname(fmt==="jpg"?"jpg":"png")});else rej(new Error("toBlob"))},type,.95);
      }catch(err){$("busy").hidden=true;rej(err)}
    },30);
  });
}
function exportFail(){status("Export failed. The canvas may be too large for this device; try a smaller size or a desktop browser.","bad")}
$("exGo").addEventListener("click",function(){exportBlob().then(function(r){save(r.blob,r.name);status("Saved "+r.name+" ("+S.W+" × "+S.H+", "+(r.blob.size/1024).toFixed(0)+" KB).","ok")},exportFail)});
$("exShare").addEventListener("click",function(){
  exportBlob().then(function(r){
    var file=new File([r.blob],r.name,{type:r.blob.type});
    if(navigator.canShare&&navigator.canShare({files:[file]})){
      navigator.share({files:[file],title:r.name,text:"Mask "+S.W+" × "+S.H+" made with AVTOOLS"}).then(function(){status("Shared "+r.name+".","ok")},function(){status("")});
    }else{save(r.blob,r.name);status("This browser can't share files directly, so it was downloaded instead. Attach it to your email or Teams message.")}
  },exportFail);
});

/* ---------------- Keyboard ---------------- */
document.addEventListener("keydown",function(e){
  var t=e.target,typing=t&&(t.tagName==="INPUT"&&t.type!=="checkbox"&&t.type!=="range"||t.tagName==="TEXTAREA"||t.tagName==="SELECT");
  var mod=e.ctrlKey||e.metaKey;
  if(mod&&(e.key==="z"||e.key==="Z")&&!typing){e.preventDefault();if(e.shiftKey)redo();else undo();return}
  if(mod&&(e.key==="y")&&!typing){e.preventDefault();redo();return}
  if(typing)return;
  var L=selLayer();
  if(mod&&e.key==="d"&&L){e.preventDefault();duplicate(L);commit();return}
  if(mod)return;
  if((e.key==="Delete"||e.key==="Backspace")&&L){e.preventDefault();removeLayer(L);commit();return}
  if(e.key==="Escape"){if(pen)cancelPen();else select(null);return}
  if(e.key==="Enter"&&pen){finishPen();return}
  var map={v:"select",r:"rect",o:"ellipse",t:"text",b:"brush",e:"eraser",l:"lasso",p:"pen"};
  if(map[e.key]){setTool(map[e.key]);return}
  if(e.key==="["||e.key==="]"){brush.size=clamp(Math.round(brush.size*(e.key==="]"?1.2:1/1.2)),1,MAXDIM);renderTopts();drawOv();return}
  if(L&&e.key.indexOf("Arrow")===0){
    e.preventDefault();var st=e.shiftKey?10:1,dx=e.key==="ArrowLeft"?-st:e.key==="ArrowRight"?st:0,dy=e.key==="ArrowUp"?-st:e.key==="ArrowDown"?st:0;
    if(L.type==="shape"||L.type==="text"){L.cx+=dx;L.cy+=dy}else mapPoints(L,JSON.parse(JSON.stringify(L)),function(x,y){return [x+dx,y+dy]});
    syncProps();requestRender();clearTimeout(nudgeT);nudgeT=setTimeout(commit,400);
  }
});
var nudgeT=0;

/* ---------------- Start ---------------- */
var restored=false;
try{var saved=localStorage.getItem(STORE);if(saved)restored=load(saved)}catch(_){}
if(!restored){
  var start=newShape("rect",S.W/2,S.H/2,S.W*.6,S.H*.6);start.radius=40;start.feather=60;start.fcurve="smooth";S.layers.push(start);selId=start.id;
  syncCanvasInputs();renderLayers();buildProps();commit();
}
setTool("select");
layout();
if(window.ResizeObserver)new ResizeObserver(function(){layout()}).observe($("stagebox"));
else window.addEventListener("resize",layout);
window.__mask={S:S,quick:quick,setTool:setTool,buildOutput:buildOutput,select:select,commit:commit};
})();
