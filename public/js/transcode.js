/* AVTOOLS transcode page: ffmpeg.wasm (single-thread core, loaded from jsDelivr) for video/audio,
   canvas for images. No server, files never leave the device. */
(function(){
"use strict";
function $(id){return document.getElementById(id)}

/* ---------------- tabs ---------------- */
[].forEach.call(document.querySelectorAll("[data-tab]"),function(b){
  b.addEventListener("click",function(){
    [].forEach.call(document.querySelectorAll("[data-tab]"),function(x){x.setAttribute("aria-pressed",x===b?"true":"false")});
    $("tab-av").hidden=b.getAttribute("data-tab")!=="av";
    $("tab-img").hidden=b.getAttribute("data-tab")!=="img";
  });
});

/* ---------------- helpers ---------------- */
function bytes(n){if(n<1024)return n+" B";var u=["KB","MB","GB"],i=-1;do{n/=1024;i++}while(n>=1024&&i<2);return n.toFixed(n<10?2:n<100?1:0)+" "+u[i]}
function hms(s){if(!isFinite(s)||s<0)return "-";s=Math.round(s);var h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return (h?h+":"+(m<10?"0":""):"")+m+":"+(x<10?"0":"")+x}
function base(name){return name.replace(/\.[^.]+$/,"")}
function opts(sel,list,val){sel.textContent="";list.forEach(function(p){var o=document.createElement("option");o.value=p[0];o.textContent=p[1];sel.appendChild(o)});if(val!=null)sel.value=val}
function dropzone(label,input,onFiles){
  ["dragenter","dragover"].forEach(function(t){label.addEventListener(t,function(e){e.preventDefault();label.classList.add("over")})});
  ["dragleave","drop"].forEach(function(t){label.addEventListener(t,function(e){e.preventDefault();label.classList.remove("over")})});
  label.addEventListener("drop",function(e){if(e.dataTransfer&&e.dataTransfer.files.length)onFiles(e.dataTransfer.files)});
  input.addEventListener("change",function(){if(input.files.length)onFiles(input.files);input.value=""});
}

/* =====================================================================
   VIDEO AND AUDIO
   ===================================================================== */
var CORE_VER="0.12.10";
var CORE_BASE="https://cdn.jsdelivr.net/npm/@ffmpeg/core@"+CORE_VER+"/dist/umd/";

// Worker source: loads the core with importScripts, runs ffmpeg synchronously off the main thread.
var WORKER_SRC=[
"var core=null;",
"function post(id,type,data,tr){self.postMessage({id:id,type:type,data:data},tr||[])}",
"self.onmessage=async function(e){var m=e.data,id=m.id;try{",
" if(m.type==='load'){",
"  importScripts(m.data.coreURL);",
"  core=await self.createFFmpegCore({mainScriptUrlOrBlob:m.data.coreURL+'#'+btoa(JSON.stringify({wasmURL:m.data.wasmURL,workerURL:''}))});",
"  core.setLogger(function(d){post(0,'log',d.message)});",
"  core.setProgress(function(d){post(0,'progress',d)});",
"  post(id,'ok',true);",
" }else if(m.type==='mount'){",
"  var f=m.data.file,useW=!!(core.FS.filesystems&&core.FS.filesystems.WORKERFS);",
"  try{core.FS.unmount('/in')}catch(_){}",
"  try{core.FS.mkdir('/in')}catch(_){}",
"  if(useW){core.FS.mount(core.FS.filesystems.WORKERFS,{files:[f]},'/in')}",
"  else{core.FS.writeFile('/in/'+f.name,new Uint8Array(await f.arrayBuffer()))}",
"  post(id,'ok',useW);",
" }else if(m.type==='unmount'){",
"  try{core.FS.unmount('/in')}catch(_){try{core.FS.readdir('/in').forEach(function(n){if(n!=='.'&&n!=='..')core.FS.unlink('/in/'+n)})}catch(__){}}",
"  post(id,'ok',true);",
" }else if(m.type==='exec'){",
"  core.setTimeout(-1);core.exec.apply(core,m.data.args);var r=core.ret;core.reset();post(id,'ok',r);",
" }else if(m.type==='read'){",
"  var d=core.FS.readFile(m.data.path);core.FS.unlink(m.data.path);post(id,'ok',d,[d.buffer]);",
" }else if(m.type==='rm'){",
"  try{core.FS.unlink(m.data.path)}catch(_){}post(id,'ok',true);",
" }",
"}catch(err){post(id,'err',String(err&&err.message||err))}};"
].join("\n");

var eng={worker:null,coreURL:null,wasmURL:null,ready:null,seq:1,pending:{},onLog:null,onProgress:null};

function fetchBlobURL(url,type,onBytes){
  return fetch(url).then(function(r){
    if(!r.ok)throw new Error("Download failed ("+r.status+")");
    var total=+r.headers.get("content-length")||0;
    if(!r.body||!r.body.getReader)return r.blob().then(function(b){onBytes(b.size,total||b.size);return b});
    var rd=r.body.getReader(),chunks=[],got=0;
    function pump(){return rd.read().then(function(x){if(x.done)return new Blob(chunks,{type:type});chunks.push(x.value);got+=x.value.length;onBytes(got,total);return pump()})}
    return pump();
  }).then(function(b){return URL.createObjectURL(new Blob([b],{type:type}))});
}
function call(type,data,tr){
  return new Promise(function(res,rej){var id=eng.seq++;eng.pending[id]={res:res,rej:rej};eng.worker.postMessage({id:id,type:type,data:data},tr||[])});
}
function startWorker(){
  eng.worker=new Worker(URL.createObjectURL(new Blob([WORKER_SRC],{type:"text/javascript"})));
  eng.worker.onmessage=function(e){
    var m=e.data;
    if(m.type==="log"){if(eng.onLog)eng.onLog(m.data);return}
    if(m.type==="progress"){if(eng.onProgress)eng.onProgress(m.data);return}
    var p=eng.pending[m.id];if(!p)return;delete eng.pending[m.id];
    if(m.type==="err")p.rej(new Error(m.data));else p.res(m.data);
  };
  eng.worker.onerror=function(e){Object.keys(eng.pending).forEach(function(k){eng.pending[k].rej(new Error(e.message||"Converter crashed"));delete eng.pending[k]})};
  return call("load",{coreURL:eng.coreURL,wasmURL:eng.wasmURL});
}
function loadEngine(onStatus){
  if(eng.ready)return eng.ready;
  var have={js:0,wasm:0},tot={js:0,wasm:0};
  function rep(){var g=have.js+have.wasm,t=tot.js+tot.wasm;onStatus(t?g/t:-1,"Downloading converter "+bytes(g)+(t?" of "+bytes(t):""))}
  eng.ready=Promise.all([
    fetchBlobURL(CORE_BASE+"ffmpeg-core.js","text/javascript",function(g,t){have.js=g;tot.js=t;rep()}),
    fetchBlobURL(CORE_BASE+"ffmpeg-core.wasm","application/wasm",function(g,t){have.wasm=g;tot.wasm=t;rep()})
  ]).then(function(u){eng.coreURL=u[0];eng.wasmURL=u[1];onStatus(-1,"Starting converter");return startWorker()})
    .catch(function(err){eng.ready=null;if(eng.worker){eng.worker.terminate();eng.worker=null}throw err});
  return eng.ready;
}
function resetWorker(){
  if(eng.worker)eng.worker.terminate();
  Object.keys(eng.pending).forEach(function(k){eng.pending[k].rej(new Error("cancelled"));delete eng.pending[k]});
  eng.worker=null;
  eng.ready=eng.coreURL?startWorker().then(function(){return true}):null;
  if(eng.ready)eng.ready.catch(function(){eng.ready=null});
}

/* ---------- presets ---------- */
var A_PCM=["-c:a","pcm_s24le"];
var P={
 web:   {g:"Web and review",name:"MP4 H.264, high quality",ext:"mp4",v:["-c:v","libx264","-preset","veryfast","-crf","18","-pix_fmt","yuv420p"],a:["-c:a","aac","-b:a","256k"],x:["-movflags","+faststart"],even:true},
 small: {g:"Web and review",name:"MP4 H.264, small for email or review",ext:"mp4",v:["-c:v","libx264","-preset","veryfast","-crf","27","-pix_fmt","yuv420p"],a:["-c:a","aac","-b:a","128k"],x:["-movflags","+faststart"],even:true,res:"1280x720"},
 prp:   {g:"Apple ProRes (MOV)",name:"ProRes 422 Proxy",ext:"mov",v:["-c:v","prores_ks","-profile:v","0","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM,even:true},
 prl:   {g:"Apple ProRes (MOV)",name:"ProRes 422 LT",ext:"mov",v:["-c:v","prores_ks","-profile:v","1","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM,even:true},
 pr:    {g:"Apple ProRes (MOV)",name:"ProRes 422",ext:"mov",v:["-c:v","prores_ks","-profile:v","2","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM,even:true},
 prh:   {g:"Apple ProRes (MOV)",name:"ProRes 422 HQ",ext:"mov",v:["-c:v","prores_ks","-profile:v","3","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM,even:true},
 pr4:   {g:"Apple ProRes (MOV)",name:"ProRes 4444 (keeps alpha)",ext:"mov",v:["-c:v","prores_ks","-profile:v","4","-vendor","apl0","-pix_fmt","yuva444p10le"],a:A_PCM,even:true},
 dlb:   {g:"Avid DNxHR (MOV)",name:"DNxHR LB",ext:"mov",v:["-c:v","dnxhd","-profile:v","dnxhr_lb","-pix_fmt","yuv422p"],a:A_PCM,even:true},
 dsq:   {g:"Avid DNxHR (MOV)",name:"DNxHR SQ",ext:"mov",v:["-c:v","dnxhd","-profile:v","dnxhr_sq","-pix_fmt","yuv422p"],a:A_PCM,even:true},
 dhq:   {g:"Avid DNxHR (MOV)",name:"DNxHR HQ",ext:"mov",v:["-c:v","dnxhd","-profile:v","dnxhr_hq","-pix_fmt","yuv422p"],a:A_PCM,even:true},
 rmp4:  {g:"Rewrap, no re-encode (fast)",name:"Rewrap to MP4",ext:"mp4",copy:true,x:["-movflags","+faststart"],note:"Copies the streams into a new container without touching the picture. Works for H.264, H.265 and AAC. ProRes, DNxHR and PCM audio need MOV instead."},
 rmov:  {g:"Rewrap, no re-encode (fast)",name:"Rewrap to MOV",ext:"mov",copy:true,note:"Copies the streams into a MOV without re-encoding. Quick way to fix a file that won't open in an editor or media server."},
 bprp:  {g:"Black video with this audio",name:"Black video, ProRes 422 Proxy MOV",ext:"mov",black:true,v:["-c:v","prores_ks","-profile:v","0","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM},
 bpr:   {g:"Black video with this audio",name:"Black video, ProRes 422 MOV",ext:"mov",black:true,v:["-c:v","prores_ks","-profile:v","2","-vendor","apl0","-pix_fmt","yuv422p10le"],a:A_PCM},
 bdlb:  {g:"Black video with this audio",name:"Black video, DNxHR LB MOV",ext:"mov",black:true,v:["-c:v","dnxhd","-profile:v","dnxhr_lb","-pix_fmt","yuv422p"],a:A_PCM},
 bweb:  {g:"Black video with this audio",name:"Black video, H.264 MP4",ext:"mp4",black:true,v:["-c:v","libx264","-preset","veryfast","-tune","stillimage","-crf","23","-pix_fmt","yuv420p"],a:["-c:a","aac","-b:a","320k"],x:["-movflags","+faststart"]},
 wav:   {g:"Audio only",name:"WAV, 48 kHz 24-bit",ext:"wav",audio:true,a:["-c:a","pcm_s24le","-ar","48000"]},
 wav16: {g:"Audio only",name:"WAV, 48 kHz 16-bit",ext:"wav",audio:true,a:["-c:a","pcm_s16le","-ar","48000"]},
 mp3:   {g:"Audio only",name:"MP3, 320 kb/s",ext:"mp3",audio:true,a:["-c:a","libmp3lame","-b:a","320k"]}
};
var VIDEO_KEYS=["web","small","prp","prl","pr","prh","pr4","dlb","dsq","dhq","rmp4","rmov","wav","wav16","mp3"];
var AUDIO_KEYS=["bprp","bpr","bdlb","bweb","wav","wav16","mp3"];
var RES=[["src","Source"],["3840x2160","UHD 3840×2160"],["1920x1080","HD 1920×1080"],["1280x720","720p 1280×720"],["1080x1920","Vertical 1080×1920"],["1080x1080","Square 1080×1080"]];
var FPS=[["src","Source"],["23.976","23.976"],["24","24"],["25","25"],["29.97","29.97"],["30","30"],["50","50"],["59.94","59.94"],["60","60"]];
var RATIONAL={"23.976":"24000/1001","29.97":"30000/1001","59.94":"60000/1001"};

var cur={file:null,info:null,busy:false,result:null};

function fillPresets(){
  var audioOnly=cur.info&&!cur.info.video&&cur.info.audio;
  var keys=audioOnly?AUDIO_KEYS:VIDEO_KEYS,sel=$("preset"),prev=sel.value,grp=null,g=null;
  sel.textContent="";
  keys.forEach(function(k){var p=P[k];if(p.g!==g){g=p.g;grp=document.createElement("optgroup");grp.label=g;sel.appendChild(grp)}var o=document.createElement("option");o.value=k;o.textContent=p.name;grp.appendChild(o)});
  sel.value=keys.indexOf(prev)>=0?prev:keys[0];
  presetChanged();
}
function presetChanged(){
  var p=P[$("preset").value],black=!!p.black;
  // black video has no source picture, so the "same as source" choices don't apply
  opts($("vres"),black?RES.slice(1):RES,black?"1920x1080":(p.res||"src"));
  opts($("vfps"),black?FPS.slice(1):FPS,black?"25":"src");
  if(p.copy||p.audio||black)$("vaud").value="keep";
  applyDisabled();
  var note=p.note||"";
  if(black)note="Makes a black picture at the size and frame rate you choose, with the audio underneath. Lower frame rates convert faster.";
  else if(/^pr|^d/.test($("preset").value)&&!p.copy)note="Edit and playback codec with 24-bit PCM audio. Files are large, roughly "+(p.v[3]==="0"||p.v[3]==="dnxhr_lb"?"20":p.v[3]==="1"?"45":p.v[3]==="2"||p.v[3]==="dnxhr_sq"?"65":p.v[3]==="3"||p.v[3]==="dnxhr_hq"?"100":"150")+" GB an hour at 1080p 25.";
  else if(p.audio)note="Drops the picture and saves just the audio.";
  $("presetNote").textContent=note;
  $("presetNote").hidden=!note;
  updateCmd();
}
function applyDisabled(){
  var p=P[$("preset").value],b=cur.busy;
  $("preset").disabled=b;
  $("vres").disabled=$("vfps").disabled=b||!!(p.copy||p.audio);
  $("vaud").disabled=b||!!(p.copy||p.audio||p.black);
}
["preset"].forEach(function(id){$(id).addEventListener("change",presetChanged)});
["vres","vfps","vaud"].forEach(function(id){$(id).addEventListener("change",updateCmd)});

function buildArgs(inPath,outPath){
  var k=$("preset").value,p=P[k],a=[],res=$("vres").value,fps=$("vfps").value,dur=cur.info&&cur.info.duration;
  a.push("-hide_banner","-y");
  if(p.black){
    var wh=res.split("x"),r=RATIONAL[fps]||fps;
    a.push("-i",inPath,"-filter_complex","color=c=black:s="+wh[0]+"x"+wh[1]+":r="+r+(dur?":d="+dur.toFixed(3):"")+"[v]","-map","[v]","-map","0:a:0");
    a=a.concat(p.v,p.a);
    if(p.x)a=a.concat(p.x);
    a.push("-shortest",outPath);
    return a;
  }
  a.push("-i",inPath);
  if(p.audio){a=a.concat(["-vn","-map","0:a:0"],p.a,[outPath]);return a}
  if(p.copy){a=a.concat(["-map","0:v?","-map","0:a?","-c","copy"]);if(p.x)a=a.concat(p.x);a.push(outPath);return a}
  var vf=[];
  if(res!=="src"){var d=res.split("x");vf.push("scale="+d[0]+":"+d[1]+":force_original_aspect_ratio=decrease","pad="+d[0]+":"+d[1]+":(ow-iw)/2:(oh-ih)/2:color=black","setsar=1")}
  else if(p.even)vf.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  if(fps!=="src")vf.push("fps="+(RATIONAL[fps]||fps));
  a.push("-map","0:v:0");
  if($("vaud").value==="keep")a.push("-map","0:a?");
  if(vf.length)a.push("-vf",vf.join(","));
  a=a.concat(p.v);
  if($("vaud").value==="keep")a=a.concat(p.a);else a.push("-an");
  if(p.x)a=a.concat(p.x);
  a.push(outPath);
  return a;
}
function outName(){var p=P[$("preset").value];return base(cur.file.name)+"_"+$("preset").value+"."+p.ext}
function shellQuote(s){return /^[\w\-.:\/+=,]+$/.test(s)?s:'"'+s.replace(/(["\\$`])/g,"\\$1")+'"'}
function updateCmd(){
  if(!cur.file){$("avCmd").textContent="Choose a file to see the FFmpeg command.";return}
  var args=buildArgs(cur.file.name,outName()).filter(function(x){return x!=="-hide_banner"});
  $("avCmd").textContent="ffmpeg "+args.map(shellQuote).join(" ");
}
$("avCopy").addEventListener("click",function(){
  var t=$("avCmd").textContent;
  (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(function(){$("avCopyMsg").textContent="Copied"},function(){$("avCopyMsg").textContent="Select the text and copy it manually"});
  setTimeout(function(){$("avCopyMsg").textContent=""},2500);
});

/* ---------- progress UI ---------- */
var logBuf=[],tStart=0,timer=null;
function log(line){logBuf.push(line);if(logBuf.length>400)logBuf.shift();$("avLog").textContent=logBuf.join("\n")}
function prog(frac,text){
  $("avProg").hidden=false;
  var bar=$("avBar");
  if(frac<0){bar.classList.add("ind")}else{bar.classList.remove("ind");bar.firstElementChild.style.width=Math.min(100,frac*100).toFixed(1)+"%"}
  if(text)$("avStat").textContent=text;
}
function setBusy(b){
  cur.busy=b;
  $("avGo").disabled=b||!cur.file;
  $("avCancel").hidden=!b;
  $("avFile").disabled=b;
  applyDisabled();
  goLabel();
}
function goLabel(){$("avGo").textContent=cur.busy?"Working…":cur.file?"Convert":"Choose a file first"}

/* ---------- probe ---------- */
function parseInfo(lines){
  var t=lines.join("\n"),info={duration:0,video:null,audio:null};
  var m=t.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if(m)info.duration=(+m[1])*3600+(+m[2])*60+parseFloat(m[3]);
  lines.forEach(function(l){
    var v=l.match(/Stream #\d+:\d+.*?: Video: ([^,\s(]+)(.*)$/);
    if(v&&!info.video&&!/attached pic/.test(l)){
      var wh=v[2].match(/\b(\d{2,5})x(\d{2,5})\b/),f=v[2].match(/([\d.]+) fps/)||v[2].match(/([\d.]+) tbr/);
      var prof=v[2].match(/^\s*\(([^)]+)\)/);
      info.video={codec:v[1],profile:prof?prof[1]:"",w:wh?+wh[1]:0,h:wh?+wh[2]:0,fps:f?f[1]:"",alpha:/yuva|rgba|argb|bgra|gbrap/.test(v[2])};
    }
    var a=l.match(/Stream #\d+:\d+.*?: Audio: ([^,\s(]+)(.*)$/);
    if(a&&!info.audio){
      var hz=a[2].match(/(\d+) Hz/),ch=a[2].match(/Hz,\s*([^,]+)/);
      info.audio={codec:a[1],hz:hz?+hz[1]:0,ch:ch?ch[1].trim():""};
    }
  });
  return info;
}
var NICE={prores:"ProRes",h264:"H.264",hevc:"H.265",dnxhd:"DNxHD/HR",notchlc:"NotchLC",hap:"HAP",mjpeg:"Motion JPEG",vp9:"VP9",av1:"AV1",mpeg2video:"MPEG-2",pcm_s24le:"PCM 24-bit",pcm_s16le:"PCM 16-bit",pcm_s32le:"PCM 32-bit",pcm_f32le:"PCM float",pcm_s24be:"PCM 24-bit",pcm_s16be:"PCM 16-bit",aac:"AAC",mp3:"MP3",opus:"Opus",flac:"FLAC"};
function showInfo(){
  var f=cur.file,i=cur.info;
  $("avInfo").hidden=false;
  $("iName").textContent=f.name;$("iSize").textContent=bytes(f.size);
  $("iDur").textContent=i&&i.duration?hms(i.duration):"-";
  if(i&&i.video){$("iVid").textContent=(NICE[i.video.codec]||i.video.codec)+(i.video.profile&&i.video.codec==="prores"?" "+i.video.profile:"");$("iVidSub").textContent=(i.video.w?i.video.w+"×"+i.video.h:"")+(i.video.fps?" · "+i.video.fps+" fps":"")+(i.video.alpha?" · alpha":"")}
  else{$("iVid").textContent=i?"None":"-";$("iVidSub").textContent=i&&i.audio?"Audio only. Black video presets are available.":""}
  if(i&&i.audio){$("iAud").textContent=NICE[i.audio.codec]||i.audio.codec;$("iAudSub").textContent=(i.audio.hz?(i.audio.hz/1000)+" kHz":"")+(i.audio.ch?" · "+i.audio.ch:"")}
  else{$("iAud").textContent=i?"None":"-";$("iAudSub").textContent=""}
}

/* ---------- choose file ---------- */
function clearResult(){if(cur.result){URL.revokeObjectURL(cur.result);cur.result=null}$("avResult").hidden=true;$("avResult").textContent=""}
dropzone($("avDrop"),$("avFile"),function(files){
  if(cur.busy)return;
  var f=files[0];clearResult();$("avErr").textContent="";
  cur.file=f;cur.info=null;
  // quick guess from the file type so the presets make sense before the probe finishes
  var isAudio=/^audio\//.test(f.type)||/\.(wav|aiff?|flac|mp3|m4a|ogg|opus)$/i.test(f.name);
  cur.info={duration:0,video:isAudio?null:{},audio:{}};
  showInfo();fillPresets();setBusy(true);
  $("avStat").textContent="Reading file";
  probe().then(function(){setBusy(false);$("avProg").hidden=true},function(err){setBusy(false);$("avProg").hidden=true;if(err.message!=="cancelled")$("avErr").textContent=friendly(err)});
});
function probe(){
  var lines=[];
  return loadEngine(prog).then(function(){
    prog(-1,"Reading file");
    eng.onLog=function(l){lines.push(l);log(l)};
    return call("mount",{file:cur.file});
  }).then(function(){return call("exec",{args:["-hide_banner","-i","/in/"+cur.file.name]})})
    .then(function(){return call("unmount",{})})
    .then(function(){
      eng.onLog=log;
      var info=parseInfo(lines);
      if(!info.video&&!info.audio)throw new Error("Couldn't find any video or audio in this file. It may be damaged, or a format the browser converter doesn't support.");
      cur.info=info;showInfo();fillPresets();
    });
}

/* ---------- convert ---------- */
function friendly(err){
  var m=String(err&&err.message||err);
  if(/Failed to fetch|NetworkError|Download failed/i.test(m))return "Couldn't download the converter. Check your connection and try again.";
  if(/memory|Out of bounds|RangeError|Aborted\(\)/i.test(m))return "Ran out of memory. The file is probably too big to convert in a browser. Copy the command below and run it with FFmpeg on your computer.";
  return m;
}
$("avGo").addEventListener("click",function(){
  if(!cur.file||cur.busy)return;
  clearResult();$("avErr").textContent="";
  var p=P[$("preset").value],out="/out."+p.ext,args=buildArgs("/in/"+cur.file.name,out),name=outName();
  var dur=cur.info&&cur.info.duration||0,tail=[];
  setBusy(true);tStart=Date.now();
  timer=setInterval(function(){$("avTime").textContent=hms((Date.now()-tStart)/1000)},500);
  log("$ ffmpeg "+args.join(" "));
  loadEngine(prog).then(function(){
    prog(dur?0:-1,"Converting");
    eng.onLog=function(l){
      log(l);tail.push(l);if(tail.length>12)tail.shift();
      var t=l.match(/time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if(t&&dur){var s=(+t[1])*3600+(+t[2])*60+parseFloat(t[3]),f=s/dur,el=(Date.now()-tStart)/1000;
        prog(f,"Converting "+Math.round(f*100)+"%"+(f>0.02?" · about "+hms(el/f-el)+" left":""))}
    };
    return call("mount",{file:cur.file});
  }).then(function(){return call("exec",{args:args})})
    .then(function(ret){
      return call("unmount",{}).then(function(){
        if(ret!==0){call("rm",{path:out});throw new Error(explain(tail))}
        prog(1,"Saving file");
        return call("read",{path:out});
      });
    })
    .then(function(data){
      var blob=new Blob([data],{type:p.ext==="mp4"?"video/mp4":p.ext==="mov"?"video/quicktime":p.ext==="wav"?"audio/wav":"audio/mpeg"});
      cur.result=URL.createObjectURL(blob);
      var el=(Date.now()-tStart)/1000;
      var r=$("avResult");r.hidden=false;r.innerHTML="";
      var box=document.createElement("div");box.className="result";
      var meta=document.createElement("div");meta.className="meta";
      var b=document.createElement("b");b.textContent=name;
      var s=document.createElement("small");s.textContent=bytes(blob.size)+" · converted in "+hms(el);
      meta.appendChild(b);meta.appendChild(s);
      var a=document.createElement("a");a.className="btn2 primary";a.href=cur.result;a.download=name;a.textContent="Download";
      box.appendChild(meta);box.appendChild(a);r.appendChild(box);
      $("avProg").hidden=true;
    })
    .catch(function(err){
      if(err.message==="cancelled")return;
      $("avErr").textContent=friendly(err);$("avProg").hidden=true;
    })
    .then(function(){clearInterval(timer);$("avTime").textContent="";eng.onLog=log;setBusy(false)});
});
function explain(tail){
  var t=tail.join("\n");
  if(/codec not currently supported in container|Could not find tag for codec/i.test(t))return "That codec can't go in this container. For ProRes, DNxHR or PCM audio, choose Rewrap to MOV instead.";
  if(/Stream map '0:a:0' matches no streams|matches no streams/i.test(t))return "This file has no audio track to use.";
  if(/Unknown encoder|Encoder not found/i.test(t))return "This browser build of FFmpeg doesn't include that encoder.";
  if(/Invalid data found|could not find codec parameters|Unsupported codec/i.test(t))return "The browser converter can't read this file's format.";
  var last=tail.filter(function(l){return l&&!/^\s*$/.test(l)}).slice(-2).join(" ");
  return "Conversion failed. "+(last?"FFmpeg said: "+last:"See the converter log for details.");
}
$("avCancel").addEventListener("click",function(){
  resetWorker();clearInterval(timer);$("avTime").textContent="";
  $("avProg").hidden=true;$("avErr").textContent="Cancelled.";
  setBusy(false);
});

opts($("vres"),RES,"src");opts($("vfps"),FPS,"src");
fillPresets();

/* =====================================================================
   IMAGES
   ===================================================================== */
var IMG_FMT=[["image/png","PNG","png"],["image/jpeg","JPEG","jpg"],["image/webp","WebP","webp"],["image/avif","AVIF","avif"]];
var IMG_SIZE=[["orig","Original size"],["3840x2160","UHD 3840×2160"],["1920x1080","HD 1920×1080"],["1280x720","720p 1280×720"],["1080x1920","Vertical / story 1080×1920"],["1080x1350","Portrait post 1080×1350"],["1080x1080","Square 1080×1080"],["1200x630","Link preview 1200×630"],["long3840","Long edge 3840 px"],["long1920","Long edge 1920 px"],["long1280","Long edge 1280 px"],["half","Half size (50%)"],["custom","Custom size"]];
var images=[];// {file,url,w,h,out:{blob,url,name}}

// only offer formats the browser can actually encode
(function(){
  var c=document.createElement("canvas");c.width=c.height=2;
  var ok=IMG_FMT.filter(function(f){return f[0]==="image/png"||c.toDataURL(f[0]).indexOf("data:"+f[0])===0});
  opts($("ifmt"),ok.map(function(f){return [f[0],f[1]]}),"image/png");
})();
opts($("isize"),IMG_SIZE,"orig");
function ext(mime){for(var i=0;i<IMG_FMT.length;i++)if(IMG_FMT[i][0]===mime)return IMG_FMT[i][2]}
function imgOpts(){
  var size=$("isize").value,fmt=$("ifmt").value;
  $("iCustomRow").hidden=size!=="custom";
  var exact=/^\d+x\d+$/.test(size)||size==="custom";
  $("ifit").disabled=!exact;
  $("ibg").disabled=!(exact&&$("ifit").value==="contain")&&fmt!=="image/jpeg";
  $("iq").disabled=fmt==="image/png";
  // JPEG has no transparency
  var t=$("ibg").querySelector("option[value=transparent]");t.disabled=fmt==="image/jpeg";
  if(fmt==="image/jpeg"&&$("ibg").value==="transparent")$("ibg").value="#000000";
  images.forEach(function(it){if(it.out){URL.revokeObjectURL(it.out.url);it.out=null}});
  renderList();
}
["ifmt","isize","ifit","ibg","iw","ih"].forEach(function(id){$(id).addEventListener(id==="iw"||id==="ih"?"input":"change",imgOpts)});
$("iq").addEventListener("input",function(){$("iqOut").textContent=$("iq").value});
$("iq").addEventListener("change",imgOpts);

function loadImg(file){
  return new Promise(function(res,rej){
    var url=URL.createObjectURL(file),im=new Image();
    im.onload=function(){res({file:file,url:url,img:im,w:im.naturalWidth||1024,h:im.naturalHeight||1024,out:null})};
    im.onerror=function(){URL.revokeObjectURL(url);rej(new Error(file.name+": your browser can't open this image type."))};
    im.src=url;
  });
}
dropzone($("imgDrop"),$("imgFile"),function(files){
  $("imgErr").textContent="";
  var list=[].filter.call(files,function(f){return /^image\//.test(f.type)||/\.(png|jpe?g|webp|avif|gif|bmp|svg|heic)$/i.test(f.name)});
  if(!list.length){$("imgErr").textContent="Those don't look like image files.";return}
  Promise.all(list.map(function(f){return loadImg(f).catch(function(e){return e})})).then(function(res){
    var errs=[];
    res.forEach(function(r){if(r instanceof Error)errs.push(r.message);else images.push(r)});
    $("imgErr").textContent=errs.join(" ");
    renderList();
  });
});
function target(it){
  var size=$("isize").value,w=it.w,h=it.h;
  if(size==="orig")return {w:w,h:h,exact:false};
  if(size==="half")return {w:Math.max(1,Math.round(w/2)),h:Math.max(1,Math.round(h/2)),exact:false};
  var lm=size.match(/^long(\d+)$/);
  if(lm){var L=+lm[1],k=L/Math.max(w,h);return {w:Math.max(1,Math.round(w*k)),h:Math.max(1,Math.round(h*k)),exact:false}}
  var tw,th;
  if(size==="custom"){tw=parseInt($("iw").value,10);th=parseInt($("ih").value,10);if(!(tw>0&&th>0&&tw<=16384&&th<=16384))return null}
  else{var d=size.split("x");tw=+d[0];th=+d[1]}
  if($("ifit").value==="scale"){var s=Math.min(tw/w,th/h);return {w:Math.max(1,Math.round(w*s)),h:Math.max(1,Math.round(h*s)),exact:false}}
  return {w:tw,h:th,exact:true};
}
function renderList(){
  var box=$("imgList");box.textContent="";
  images.forEach(function(it,i){
    var t=target(it),row=document.createElement("div");row.className="imgrow";
    var im=document.createElement("img");im.src=it.url;im.alt="";row.appendChild(im);
    var meta=document.createElement("div");meta.className="meta";
    var b=document.createElement("b");b.textContent=it.file.name;
    var s=document.createElement("small");
    s.textContent=it.w+"×"+it.h+" · "+bytes(it.file.size)+"  →  "+(t?t.w+"×"+t.h:"?")+(it.out?" · "+bytes(it.out.blob.size):"");
    meta.appendChild(b);meta.appendChild(s);row.appendChild(meta);
    if(it.out){var a=document.createElement("a");a.className="dl";a.href=it.out.url;a.download=it.out.name;a.textContent="Download";row.appendChild(a)}
    var x=document.createElement("button");x.type="button";x.className="x";x.setAttribute("aria-label","Remove "+it.file.name);x.textContent="×";
    x.addEventListener("click",function(){URL.revokeObjectURL(it.url);if(it.out)URL.revokeObjectURL(it.out.url);images.splice(i,1);renderList()});
    row.appendChild(x);box.appendChild(row);
  });
  var n=images.length,done=n&&images.every(function(it){return it.out});
  $("imgGo").disabled=!n;
  $("imgGo").textContent=n?(done?"Converted":"Convert "+n+" image"+(n===1?"":"s")):"Add images first";
  if(done)$("imgGo").disabled=true;
  $("imgZip").hidden=!(done&&n>1);
  $("imgClear").hidden=!n;
  var bad=$("isize").value==="custom"&&!target({w:1,h:1});
  $("iw").classList.toggle("bad",bad);$("ih").classList.toggle("bad",bad);
  if(bad)$("imgErr").textContent="Enter a width and height between 1 and 16384 px.";
  else if(/^Enter a width/.test($("imgErr").textContent))$("imgErr").textContent="";
}
function render(it){
  var t=target(it);if(!t)return Promise.reject(new Error("Check the custom size."));
  var fmt=$("ifmt").value,bg=$("ibg").value,fit=$("ifit").value;
  var c=document.createElement("canvas");c.width=t.w;c.height=t.h;
  var g=c.getContext("2d");g.imageSmoothingEnabled=true;g.imageSmoothingQuality="high";
  if(bg!=="transparent"&&(fmt==="image/jpeg"||(t.exact&&fit==="contain"))){g.fillStyle=bg;g.fillRect(0,0,t.w,t.h)}
  if(fmt==="image/jpeg"&&bg==="transparent"){g.fillStyle="#000";g.fillRect(0,0,t.w,t.h)}
  var dx=0,dy=0,dw=t.w,dh=t.h;
  if(t.exact&&fit!=="stretch"){
    var s=fit==="cover"?Math.max(t.w/it.w,t.h/it.h):Math.min(t.w/it.w,t.h/it.h);
    dw=it.w*s;dh=it.h*s;dx=(t.w-dw)/2;dy=(t.h-dh)/2;
  }
  g.drawImage(it.img,dx,dy,dw,dh);
  return new Promise(function(res,rej){
    c.toBlob(function(b){if(!b)return rej(new Error(it.file.name+": couldn't encode this image. Try a smaller size."));
      var name=base(it.file.name)+(t.w!==it.w||t.h!==it.h?"_"+t.w+"x"+t.h:"")+"."+ext(fmt);
      res({blob:b,url:URL.createObjectURL(b),name:name})},fmt,fmt==="image/png"?undefined:(+$("iq").value)/100);
  });
}
$("imgGo").addEventListener("click",function(){
  $("imgGo").disabled=true;$("imgGo").textContent="Converting…";$("imgErr").textContent="";
  var i=0;
  (function next(){
    if(i>=images.length){renderList();if(images.length===1&&images[0].out){var a=document.createElement("a");a.href=images[0].out.url;a.download=images[0].out.name;document.body.appendChild(a);a.click();a.remove()}return}
    var it=images[i++];
    if(it.out)return next();
    render(it).then(function(o){it.out=o;renderList();$("imgGo").textContent="Converting "+i+" of "+images.length+"…";setTimeout(next,0)},function(e){$("imgErr").textContent=e.message;setTimeout(next,0)});
  })();
});
$("imgClear").addEventListener("click",function(){images.forEach(function(it){URL.revokeObjectURL(it.url);if(it.out)URL.revokeObjectURL(it.out.url)});images=[];$("imgErr").textContent="";renderList()});

/* ---------- minimal ZIP writer (store, no compression: images are already compressed) ---------- */
var CRC=(function(){var t=new Uint32Array(256);for(var n=0;n<256;n++){var c=n;for(var k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(u8){var c=0xFFFFFFFF;for(var i=0;i<u8.length;i++)c=CRC[(c^u8[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0}
function zip(files){// files: [{name, data:Uint8Array}]
  var parts=[],central=[],off=0,enc=new TextEncoder(),used={};
  files.forEach(function(f){
    var nm=f.name,k=1;while(used[nm]){nm=f.name.replace(/(\.[^.]+)?$/,"_"+(++k)+"$1")}used[nm]=1;
    var name=enc.encode(nm),crc=crc32(f.data),sz=f.data.length;
    var h=new DataView(new ArrayBuffer(30));
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);
    h.setUint16(10,0,true);h.setUint16(12,0x21,true);h.setUint32(14,crc,true);h.setUint32(18,sz,true);h.setUint32(22,sz,true);
    h.setUint16(26,name.length,true);h.setUint16(28,0,true);
    parts.push(h.buffer,name,f.data);
    var c=new DataView(new ArrayBuffer(46));
    c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(10,0,true);
    c.setUint16(12,0,true);c.setUint16(14,0x21,true);c.setUint32(16,crc,true);c.setUint32(20,sz,true);c.setUint32(24,sz,true);
    c.setUint16(28,name.length,true);c.setUint32(42,off,true);
    central.push(c.buffer,name);
    off+=30+name.length+sz;
  });
  var csize=central.reduce(function(s,p){return s+(p.byteLength)},0);
  var e=new DataView(new ArrayBuffer(22));
  e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,csize,true);e.setUint32(16,off,true);
  return new Blob(parts.concat(central,[e.buffer]),{type:"application/zip"});
}
$("imgZip").addEventListener("click",function(){
  $("imgZip").disabled=true;$("imgZip").textContent="Building ZIP…";
  Promise.all(images.filter(function(it){return it.out}).map(function(it){return it.out.blob.arrayBuffer().then(function(b){return {name:it.out.name,data:new Uint8Array(b)}})}))
    .then(function(list){
      var url=URL.createObjectURL(zip(list)),a=document.createElement("a");
      a.href=url;a.download="avtools-images.zip";document.body.appendChild(a);a.click();a.remove();
      setTimeout(function(){URL.revokeObjectURL(url)},60000);
    }).catch(function(e){$("imgErr").textContent=e.message})
    .then(function(){$("imgZip").disabled=false;$("imgZip").textContent="Download all as ZIP"});
});
imgOpts();
})();
