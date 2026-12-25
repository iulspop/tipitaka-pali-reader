// Offline release benchmark. Only a pre-approved private DHP 290 preview is read.
// Use an isolated temp directory. Never invoke a share target or the audio service.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,statSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync} from "node:child_process";
const pw=createRequire(import.meta.url)("../narration-admin/node_modules/playwright");
const clip=JSON.parse(readFileSync("build/dhp290-preview.json"));
const wav=Buffer.from(clip.wav,"base64");
const sha=b=>createHash("sha256").update(b).digest("hex");
assert.equal(sha(wav),"8cb461a4094394a2bcafbccf8e7cd100d20f2ac33683e66b11848bd4824aba92");
const host="https://tipitakapalireader.org";
const fps=24;
const dir=mkdtempSync(join(tmpdir(),"tpr-video-"));
const local=join(dir,"source.wav");
writeFileSync(local,wav);
const js=readFileSync("tools/sharing/client.js","utf8");
async function editor(browser){
 const p=await browser.newPage({serviceWorkers:"block",colorScheme:"dark"});
 const unknown=[];
 p.on("pageerror",e=>unknown.push(e.message));
 await p.route("**/*",r=>{
   const u=new URL(r.request().url()),path=u.pathname;
   if(u.protocol==="blob:")return r.continue();
   if(u.origin===host){
     if(path==="/")return r.fulfill({contentType:"text/html",body:'<meta charset=utf-8><link rel=stylesheet href="/sharing.css"><script src="/sharing.js"></script>'});
     if(path==="/api/v1/share-preview")return r.fulfill({json:{choices:[clip]}});
     if(path==="/sharing.js") return r.fulfill({contentType:"text/javascript",body:js.replace("function movieFrames(canvas, c) {","window.drawTestFrames=movieFrames; function movieFrames(canvas, c) {")});
     if(path==="/sharing.css")return r.fulfill({path:"tools/sharing/style.css"});
     if(/^\/assets\/assets\/fonts\/reader\/[\w-]+\.ttf$/.test(path))return r.fulfill({path:"build/observability-release"+path});
     if(path==="/sharing-telemetry.js")return r.fulfill({contentType:"text/javascript",body:""});
   }
   unknown.push(path);return r.abort();
 });
 await p.goto(host);
 await p.evaluate(c=>{
   // Mark drawn time in milliseconds in the outer margin for independent
   // decoding after compression. Measure the real player progress bar.
   const fill=CanvasRenderingContext2D.prototype.fillRect;
   CanvasRenderingContext2D.prototype.fillRect=function(x,y,w,h){
    fill.call(this,x,y,w,h);
    if(x!==86||y!==1080||h!==4)return;
    const ms=Math.round(w*c.seconds*1000/548);
    this.save();
    for(let i=0;i<16;i++){
      this.fillStyle=ms&(1<<i)?"#fff":"#000";
      fill.call(this,40*i,1264,40,16);
    }
    this.restore();
   };
   Object.defineProperty(navigator,"canShare",{value:({files})=>files?.length===1});
   Object.defineProperty(navigator,"share",{value:async({files})=>{window.testFile=files[0]}});
   void tprOpenClip("https://palireader.org/read/"+c.request.work,"excerpt","selection","",{ids:[...new Set(c.rows.map(r=>r.id))],languages:["pi","en"]});
 },{...clip,wav:null});
 await p.waitForFunction(()=>document.querySelector("audio")?.duration>0);
 const confirm=p.locator("input[type=checkbox]");
 if(await confirm.count())await confirm.check();
 await p.evaluate(()=>document.fonts.ready.then(()=>true));
 assert.deepEqual(unknown,[]);
 return {p,unknown};
}
async function record(p,engine){
 const share=p.getByRole("button",{name:"Share video",exact:true});
 await share.click();
 await p.getByText("Video ready. Tap Share video to send it.",{exact:true}).waitFor({timeout:45000});
 await share.click();
 await p.waitForFunction(()=>window.testFile);
 const [download]=await Promise.all([p.waitForEvent("download"),p.getByText("Download video",{exact:true}).click()]);
 const file=join(dir,engine+".mp4");
 await download.saveAs(file);
 const hash=await p.evaluate(async()=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await window.testFile.arrayBuffer()))).map(b=>b.toString(16).padStart(2,"0")).join(""));
 assert.equal(hash,sha(readFileSync(file)));
 return file;
}

try {
 for(const name of process.argv.includes("--reference")?["chromium"]:["chromium","webkit"]){
  const browser=await pw[name].launch();
  try {
   const {p,unknown}=await editor(browser);
   if(process.argv.includes("--reference")){
     assert.equal(browser.version(),"159.0.8154.6");
     assert.match(execFileSync("ffmpeg",["-version"],{encoding:"utf8"}),/^ffmpeg version 9\.0\.2 /);
     for(const width of [720,1080])await reference(p,width);
     continue;
   }
   const start=performance.now();
   const file=await record(p,name);
   assert.deepEqual(unknown,[]);
   console.log(name,browser.version(),statSync(file).size,Math.round(performance.now()-start),"ms");
   measure(file,720);
  }finally{await browser.close();}
 }
}finally{rmSync(dir,{recursive:true,force:true})}

function measure(file,width){
 const probe=(...args)=>JSON.parse(execFileSync("ffprobe",["-v","error","-of","json",...args,file]));
 const streams=probe("-show_streams").streams;
 const video=streams.find(s=>s.codec_type==="video"),audio=streams.find(s=>s.codec_type==="audio");
 assert.equal(video.codec_name,"h264");
 assert.equal(video.width,width);assert.equal(video.height,width*16/9);
 assert.equal(audio.codec_name,"aac");
 const frames=probe("-select_streams","v","-show_entries","frame=best_effort_timestamp_time").frames;
 const ff=(...args)=>execFileSync("ffmpeg",["-v","error","-i",file,...args,"pipe:1"],{maxBuffer:8*1024*1024});
 const mark=ff("-an","-vf","crop=iw*8/9:ih/80:0:ih-ih/80,scale=16:1:flags=area,format=gray,settb=1/24,setpts=N","-fps_mode","passthrough","-enc_time_base","1/24","-f","rawvideo");
 assert.equal(mark.length,16*frames.length);
 const pcm=ff("-vn","-ac","1","-ar","4000","-f","s16le");
 const src=execFileSync("ffmpeg",["-v","error","-i",local,"-ar","4000","-f","s16le","pipe:1"]);
 const samples=b=>new Int16Array(b.buffer,b.byteOffset,b.length/2);
 const x=samples(src),y=samples(pcm);
 // Locate the recorded speech against the decoded original in three regions.
 const offsets=[1,9,17].map(second=>{
   let best=-1,lag;
   for(let shift=-1600;shift<=1600;shift++){
     let xx=0,xy=0,yy=0;
     for(let i=second*4000;i<(second+1)*4000;i++){
       const a=x[i],b=y[i+shift];
       xx+=a*a;yy+=b*b;xy+=a*b;
     }
     const score=xy/Math.sqrt(xx*yy);
     if(score>best){best=score;lag=shift;}
   }
   assert.ok(best>0.92,"speech correlation "+best);
   return Number(audio.start_time)*1000+lag/4;
 });
 const samplesAt=frames.map(({best_effort_timestamp_time},i)=>{
   let ms=0;
   for(let j=0;j<16;j++)if(mark[i*16+j]>128)ms|=1<<j;
   return {ms,pts:1000*Number(best_effort_timestamp_time)};
 });
 const drift=samplesAt.filter(f=>f.ms<clip.seconds*1000).map(f=>f.pts-f.ms-offsets[Math.min(2,Math.floor((f.ms+2000)/8000))]).sort((a,b)=>a-b);
 console.log({frames:frames.length,offsets,first:samplesAt[0],last:samplesAt.at(-1),drift:[0,.05,.5,.95,1].map(q=>Math.round(drift[Math.floor((drift.length-1)*q)]))});
}

// Reference encoder for the conditional media experiment. Run sequentially,
// never alongside the real-time capture, and keep just one frame in flight.
async function reference(p,width){
 const file=join(dir,"reference"+width+".mp4");
 const count=Math.ceil(clip.seconds*fps);
 const start=performance.now();
 await p.evaluate(({clip,width})=>{
   const canvas=document.createElement("canvas");
   canvas.width=width;canvas.height=width*16/9;
   canvas.getContext("2d",{alpha:false}).scale(width/720,width/720);
   const draw=window.drawTestFrames(canvas,clip);
   window.frameAt=t=>{draw(t);return canvas.toDataURL().split(",")[1];};
 },{clip:{...clip,wav:null},width});
 const {spawn}=await import("node:child_process");
 const enc=spawn("ffmpeg",["-loglevel","error","-f","image2pipe","-framerate",String(fps),"-c:v","png","-i","pipe:0","-i",local,"-c:v","libx264","-pix_fmt","yuv420p","-crf","19","-preset","veryfast","-c:a","aac","-b:a","128k","-movflags","+faststart",file],{stdio:["pipe","ignore","inherit"]});
 const exit=new Promise(resolve=>enc.on("close",resolve));
 try {
   for(let i=0;i<count;i++){
     const png=Buffer.from(await p.evaluate(t=>window.frameAt(t),i/fps),"base64");
     await new Promise((resolve,reject)=>enc.stdin.write(png,e=>e?reject(e):resolve()));
   }
 }finally{
   enc.stdin.end();
   assert.equal(await exit,0);
 }
 console.log("reference",width,statSync(file).size,Math.round(performance.now()-start),"ms");
 measure(file,width);
}

