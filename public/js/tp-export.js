/* AVTOOLS test pattern exporters: high bit depth PNG/TIFF, ZIP (PNG sequences) and an MP4 (H.264) muxer for WebCodecs.
   No external libraries: everything runs in the browser. */
(function(){
"use strict";

/* ---------- CRC32 / Adler32 ---------- */
var CRC=(function(){var t=new Uint32Array(256);for(var n=0;n<256;n++){var c=n;for(var k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(buf,crc){crc=crc===undefined?0xFFFFFFFF:crc;for(var i=0;i<buf.length;i++)crc=CRC[(crc^buf[i])&255]^(crc>>>8);return crc}
function crcDone(c){return (c^0xFFFFFFFF)>>>0}
function adler32(buf){var a=1,b=0,n=buf.length,i=0;while(n>0){var t=Math.min(n,3800);n-=t;while(t--){a+=buf[i++];b+=a}a%=65521;b%=65521}return ((b<<16)|a)>>>0}

function concat(parts){var len=0,i;for(i=0;i<parts.length;i++)len+=parts[i].length;var out=new Uint8Array(len),o=0;for(i=0;i<parts.length;i++){out.set(parts[i],o);o+=parts[i].length}return out}

/* zlib stream: native CompressionStream where available, stored (uncompressed) blocks otherwise */
function zlib(data){
  if(typeof CompressionStream!=="undefined"){
    try{
      var cs=new CompressionStream("deflate"),w=cs.writable.getWriter();
      w.write(data);w.close();
      return new Response(cs.readable).arrayBuffer().then(function(b){return new Uint8Array(b)});
    }catch(_){}
  }
  var blocks=[new Uint8Array([0x78,0x01])],off=0;
  do{
    var len=Math.min(65535,data.length-off),last=off+len>=data.length,h=new Uint8Array(5);
    h[0]=last?1:0;h[1]=len&255;h[2]=len>>8;h[3]=~len&255;h[4]=(~len>>8)&255;
    blocks.push(h,data.subarray(off,off+len));off+=len;
  }while(off<data.length);
  var ad=adler32(data);blocks.push(new Uint8Array([ad>>>24,(ad>>>16)&255,(ad>>>8)&255,ad&255]));
  return Promise.resolve(concat(blocks));
}

/* Expand an N-bit code value to 16 bits by bit replication (max code -> 65535 exactly) */
function to16(v,bits){if(bits>=16)return v;var s=16-bits;return ((v<<s)|(v>>(bits-s)))&0xFFFF}

/* ---------- PNG (8 or 16 bit RGB from code values) ---------- */
function pngChunk(type,data){
  var out=new Uint8Array(12+data.length),dv=new DataView(out.buffer);
  dv.setUint32(0,data.length);for(var i=0;i<4;i++)out[4+i]=type.charCodeAt(i);
  out.set(data,8);dv.setUint32(8+data.length,crcDone(crc32(out.subarray(4,8+data.length))));
  return out;
}
/* codes: Uint16Array RGB, values 0..2^bits-1. 8-bit data is written as an 8-bit PNG, 10/12-bit as 16-bit PNG with an sBIT chunk */
function png(W,H,codes,bits){
  var depth=bits>8?16:8,bpp=depth===16?6:3,rb=W*bpp,raw=new Uint8Array(H*(rb+1)),row=new Uint8Array(rb),prev=new Uint8Array(rb);
  for(var y=0;y<H;y++){
    var src=y*W*3,j=0,x;
    if(depth===8){for(x=0;x<W*3;x++)row[j++]=codes[src+x]}
    else{for(x=0;x<W*3;x++){var v=to16(codes[src+x],bits);row[j++]=v>>8;row[j++]=v&255}}
    var o=y*(rb+1);raw[o]=2; // "Up" filter: identical rows compress to almost nothing
    for(x=0;x<rb;x++)raw[o+1+x]=(row[x]-prev[x])&255;
    var t=prev;prev=row;row=t;
  }
  var ihdr=new Uint8Array(13),dv=new DataView(ihdr.buffer);
  dv.setUint32(0,W);dv.setUint32(4,H);ihdr[8]=depth;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
  return zlib(raw).then(function(z){
    var parts=[new Uint8Array([137,80,78,71,13,10,26,10]),pngChunk("IHDR",ihdr)];
    if(bits!==depth)parts.push(pngChunk("sBIT",new Uint8Array([bits,bits,bits])));
    parts.push(pngChunk("IDAT",z),pngChunk("IEND",new Uint8Array(0)));
    return new Blob(parts,{type:"image/png"});
  });
}

/* ---------- TIFF (uncompressed RGB, 8 or 16 bits per sample, little-endian) ---------- */
function tiff(W,H,codes,bits){
  var depth=bits>8?16:8,bytes=W*H*3*(depth/8),tags=13,ifdOff=8,ifdLen=2+tags*12+4;
  var bpsOff=ifdOff+ifdLen,resOff=bpsOff+6,dataOff=resOff+16;
  var head=new Uint8Array(dataOff),dv=new DataView(head.buffer);
  head[0]=0x49;head[1]=0x49;dv.setUint16(2,42,true);dv.setUint32(4,ifdOff,true);
  dv.setUint16(ifdOff,tags,true);var p=ifdOff+2;
  function tag(id,type,count,val){dv.setUint16(p,id,true);dv.setUint16(p+2,type,true);dv.setUint32(p+4,count,true);if(type===3&&count===1)dv.setUint16(p+8,val,true);else dv.setUint32(p+8,val,true);p+=12}
  tag(256,4,1,W);tag(257,4,1,H);tag(258,3,3,bpsOff);tag(259,3,1,1);tag(262,3,1,2);tag(273,4,1,dataOff);
  tag(277,3,1,3);tag(278,4,1,H);tag(279,4,1,bytes);tag(282,5,1,resOff);tag(283,5,1,resOff+8);tag(284,3,1,1);tag(296,3,1,2);
  dv.setUint32(p,0,true);
  for(var i=0;i<3;i++)dv.setUint16(bpsOff+i*2,depth,true);
  dv.setUint32(resOff,72,true);dv.setUint32(resOff+4,1,true);dv.setUint32(resOff+8,72,true);dv.setUint32(resOff+12,1,true);
  var body;
  if(depth===8){body=new Uint8Array(codes.length);for(i=0;i<codes.length;i++)body[i]=codes[i]}
  else{body=new Uint16Array(codes.length);for(i=0;i<codes.length;i++)body[i]=to16(codes[i],bits);
    // TIFF is little-endian here; Uint16Array uses platform order, which is little-endian on every current browser platform
  }
  return Promise.resolve(new Blob([head,body],{type:"image/tiff"}));
}

/* ---------- ZIP (stored, no compression) for image sequences ---------- */
function Zip(){this.parts=[];this.central=[];this.offset=0;this.count=0}
Zip.prototype.add=function(name,data){
  var nm=new TextEncoder().encode(name),crc=crcDone(crc32(data)),d=new Date(),
      time=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),date=((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
  var lh=new Uint8Array(30+nm.length),v=new DataView(lh.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x0800,true);v.setUint16(8,0,true);v.setUint16(10,time,true);v.setUint16(12,date,true);
  v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,nm.length,true);v.setUint16(28,0,true);lh.set(nm,30);
  var ch=new Uint8Array(46+nm.length),c=new DataView(ch.buffer);
  c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(10,0,true);c.setUint16(12,time,true);c.setUint16(14,date,true);
  c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,nm.length,true);
  c.setUint32(42,this.offset,true);ch.set(nm,46);
  this.parts.push(lh,data);this.central.push(ch);this.offset+=lh.length+data.length;this.count++;
};
Zip.prototype.finish=function(){
  var cd=0;this.central.forEach(function(x){cd+=x.length});
  var e=new Uint8Array(22),v=new DataView(e.buffer);
  v.setUint32(0,0x06054b50,true);v.setUint16(8,this.count,true);v.setUint16(10,this.count,true);v.setUint32(12,cd,true);v.setUint32(16,this.offset,true);
  return new Blob(this.parts.concat(this.central,[e]),{type:"application/zip"});
};

/* ---------- MP4 muxer for H.264 chunks from WebCodecs (constant frame rate, single video track) ---------- */
function u8(n){return [n&255]}
function u16(n){return [(n>>8)&255,n&255]}
function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]}
function s4(s){return [s.charCodeAt(0),s.charCodeAt(1),s.charCodeAt(2),s.charCodeAt(3)]}
function box(type){var kids=[].slice.call(arguments,1),parts=kids.map(function(k){return k instanceof Uint8Array?k:new Uint8Array(k)}),body=concat(parts);
  return concat([new Uint8Array(u32(8+body.length).concat(s4(type))),body])}
function full(type,ver,flags){var rest=[].slice.call(arguments,3);return box.apply(null,[type,[ver].concat(u32(flags).slice(1))].concat(rest))}
var MATRIX=[].concat(u32(0x00010000),u32(0),u32(0),u32(0),u32(0x00010000),u32(0),u32(0),u32(0),u32(0x40000000));

function Mp4(W,H,timescale,delta){this.W=W;this.H=H;this.ts=timescale;this.delta=delta;this.data=[];this.samples=[];this.avcC=null}
Mp4.prototype.add=function(chunk,meta){
  if(!this.avcC&&meta&&meta.decoderConfig&&meta.decoderConfig.description){
    var d=meta.decoderConfig.description;
    this.avcC=d instanceof ArrayBuffer?new Uint8Array(d.slice(0)):new Uint8Array(d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength));
  }
  var b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);
  this.data.push(b);this.samples.push({size:b.length,key:chunk.type==="key",pts:Math.round(chunk.timestamp*this.ts/1e6)});
};
Mp4.prototype.finish=function(){
  if(!this.avcC)throw new Error("The encoder did not return an H.264 configuration.");
  var n=this.samples.length,W=this.W,H=this.H,ts=this.ts,delta=this.delta,dur=n*delta,i;
  var ftyp=box("ftyp",s4("isom"),u32(512),s4("isom"),s4("iso2"),s4("avc1"),s4("mp41"));
  var mdatLen=0;this.data.forEach(function(x){mdatLen+=x.length});
  var dataStart=ftyp.length+8;
  var mvDur=Math.round(dur*1000/ts);
  var mvhd=full("mvhd",0,0,u32(0),u32(0),u32(1000),u32(mvDur),u32(0x00010000),u16(0x0100),u16(0),u32(0),u32(0),MATRIX,new Array(24).fill(0),u32(2));
  var tkhd=full("tkhd",0,3,u32(0),u32(0),u32(1),u32(0),u32(mvDur),u32(0),u32(0),u16(0),u16(0),u16(0),u16(0),MATRIX,u32(W*65536),u32(H*65536));
  var mdhd=full("mdhd",0,0,u32(0),u32(0),u32(ts),u32(dur),u16(0x55C4),u16(0));
  var hdlr=full("hdlr",0,0,u32(0),s4("vide"),u32(0),u32(0),u32(0),new TextEncoder().encode("AVTOOLS video\0"));
  var vmhd=full("vmhd",0,1,u16(0),u16(0),u16(0),u16(0));
  var dinf=box("dinf",full("dref",0,0,u32(1),full("url ",0,1)));
  var comp=new Array(32).fill(0),cn="AVTOOLS H.264";comp[0]=cn.length;for(i=0;i<cn.length;i++)comp[i+1]=cn.charCodeAt(i);
  var avc1=box("avc1",new Array(6).fill(0),u16(1),u16(0),u16(0),new Array(12).fill(0),u16(W),u16(H),u32(0x00480000),u32(0x00480000),u32(0),u16(1),comp,u16(0x0018),u16(0xFFFF),box("avcC",this.avcC),box("pasp",u32(1),u32(1)));
  var stsd=full("stsd",0,0,u32(1),avc1);
  var stts=full("stts",0,0,u32(1),u32(n),u32(delta));
  var keys=[];this.samples.forEach(function(s,k){if(s.key)keys.push(k+1)});
  var stssArr=[];keys.forEach(function(k){stssArr=stssArr.concat(u32(k))});
  var stss=full("stss",0,0,u32(keys.length),stssArr);
  var ctOff=[],needCt=false;this.samples.forEach(function(s,k){var o=s.pts-k*delta;ctOff.push(o);if(o!==0)needCt=true});
  var ctts=null;
  if(needCt){var ca=[];ctOff.forEach(function(o){ca=ca.concat(u32(1),u32(o>>>0))});ctts=full("ctts",1,0,u32(n),ca)}
  var stsc=full("stsc",0,0,u32(1),u32(1),u32(n),u32(1));
  var sz=new Uint8Array(n*4),sv=new DataView(sz.buffer);this.samples.forEach(function(s,k){sv.setUint32(k*4,s.size)});
  var stsz=full("stsz",0,0,u32(0),u32(n),sz);
  var stco=full("stco",0,0,u32(1),u32(dataStart));
  var stblKids=[stsd,stts,stss];if(ctts)stblKids.push(ctts);stblKids.push(stsc,stsz,stco);
  var stbl=box.apply(null,["stbl"].concat(stblKids));
  var moov=box("moov",mvhd,box("trak",tkhd,box("mdia",mdhd,hdlr,box("minf",vmhd,dinf,stbl))));
  var mdatHead=new Uint8Array(u32(8+mdatLen).concat(s4("mdat")));
  return new Blob([ftyp,mdatHead].concat(this.data,[moov]),{type:"video/mp4"});
};

function save(blob,name){
  var a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},4000);
}

window.AVX={png:png,tiff:tiff,Zip:Zip,Mp4:Mp4,save:save,crc32:function(b){return crcDone(crc32(b))}};
})();
