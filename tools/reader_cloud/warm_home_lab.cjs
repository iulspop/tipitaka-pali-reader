// Alternate identical reloads across two releases to control for machine load.
// RUNS=20 node tools/reader_cloud/warm_home_lab.cjs chromium previous/client
const fs = require("node:fs");
const assert = require("node:assert/strict");
const pw = require("../narration-admin/node_modules/playwright");
process.env.KBPS ||= "8000";
const {serve} = require("./first_load.cjs");
const [, , engine, baseline, candidate = "build/observability-release"] = process.argv;
const phone = engine === "webkit";
const output = "build/load-lab/paired-" + engine + ".json";
const runs = Number(process.env.RUNS || 20);
async function profile(browser, root, build) {
  const host = serve(root, {accurate:true, revalidate:true, route(url,req,res){
    if (url.pathname === "/") res.setHeader("Server-Timing","home;desc=100");
  }});
  await new Promise(resolve => host.server.listen(0,"127.0.0.1",resolve));
  const page = await browser.newPage({
    viewport:phone?{width:390,height:844}:{width:1440,height:900},
    hasTouch:phone,isMobile:phone,
  });
  await page.addInitScript(()=>{
    if (location.protocol !== "http:") return;
    localStorage.setItem("tpr.experience.v1","no");
    localStorage.setItem("tpr.experience.country.v1","off");
    let observer;
    Object.defineProperty(window,"tprObserve",{
      get(){return observer;},
      set(fn){observer=(...args)=>{
        if (args[0]==="ready") window.sample={status:args[1],ready:performance.now()};
        return fn(...args);
      }}
    });
  });
  return {
    close:()=>host.close(),
    async reload(i){
      await page.goto("about:blank");
      await page.goto("http://127.0.0.1:"+host.server.address().port+"/",{waitUntil:"commit"});
      await page.waitForFunction(()=>window.sample);
      const sample = await page.evaluate(()=>({...window.sample,
        home:!!document.querySelector("#instant-home"),views:document.querySelectorAll("flutter-view").length,
        controlled:!!navigator.serviceWorker.controller,
      }));
      assert.equal(sample.status,"success");
      assert.equal(sample.home,false);
      assert.equal(sample.views,1);
      assert.ok(sample.controlled);
      console.log(i,build,Math.round(sample.ready));
      return {build,i,...sample};
    }
  };
}
(async()=>{
  const browser = await pw[engine].launch({proxy:{server:"http://127.0.0.1:9",bypass:"127.0.0.1"}});
  const profiles=[],samples=[];
  try {
    profiles.push(await profile(browser,baseline,"baseline"));
    profiles.push(await profile(browser,candidate,"candidate"));
    for(let i=0;i<=runs;i++){
      for(const p of profiles) samples.push(await p.reload(i));
      fs.writeFileSync(output,JSON.stringify(samples,null,2));
      profiles.reverse();
    }
  }finally{
    for(const p of profiles) p.close();
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
