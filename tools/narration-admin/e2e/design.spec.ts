import { expect, test } from "@playwright/test";

test("section navigation preserves the current report and keyboard focus", async ({
  page,
}) => {
  await page.route("**/api/status", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  await page.getByRole("switch", { name: "Synthetic data" }).click();
  await expect(page.getByRole("button", {name:"Sections"})).toHaveCount(0);
  const help = page.getByRole("button",{name:"How active readers are counted"});
  const tip = page.getByRole("tooltip").filter({hasText:"Each browser counts once"});
  await help.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await page.getByRole("button", { name: "Reading experience" }).click();
  const heading = page.getByRole("heading", { name: "Service objectives" });
  await expect(heading).toBeVisible();
  const url = page.url();
  const sections = page.getByRole("button", { name: "Sections" });
  await sections.press("Enter");
  const item = page.getByRole("menuitem", { name: "Service objectives" });
  await expect(item).toBeVisible();
  await item.press("Enter");
  await expect(heading).toBeFocused();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Chart outcome")).toBeHidden();
  await page.getByText("Chart filters · 0 active").click();
  await page.getByLabel("Chart outcome").selectOption("failure");
  await expect(page.getByText("Chart filters · 1 active")).toBeVisible();
  await page.getByRole("button", { name: "Clear chart filters" }).click();
  await expect(page.getByLabel("Chart outcome")).toHaveValue("");
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});

test("signed-in summary paints while refreshing, isolated across logins", async ({page}) => {
  let scope = "a".repeat(64);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/", async route => {
    const res = await route.fetch();
    const html = await res.text();
    expect(html).toContain("Loading dashboard");
    const meta = encodeURIComponent(JSON.stringify({scope,config:{explore:true,defaultWindow:"28d"}}));
    await route.fulfill({response:res,body:html.replace("</head>",'<meta name="tpr-dashboard" content="'+meta+'"></head>')});
  });
  let resume!:()=>void;
  let pending = new Promise<void>(resolve=>resume=resolve);
  await page.route("**/api/analytics/query",async route=>{
    await pending;
    const response = await route.fetch({url:route.request().url()+"?synthetic=1"});
    const data = await response.json();
    data.examples=[{trace_id:"private-example"}];
    await route.fulfill({json:data});
  });
  await page.goto("/");
  const skeleton = page.locator(".skeleton[aria-label='Loading report']");
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator("i").first()).toHaveCSS("animation-name","none");
  resume();
  await expect(page.locator(".ranking strong")).toHaveText("128");
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain("private-example");
  pending = new Promise<void>(resolve=>resume=resolve);
  await page.reload();
  await expect(page.locator(".ranking strong")).toHaveText("128");
  await expect(page.getByText("Refreshing report…")).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  const before = await page.locator(".atlas").boundingBox();
  resume();
  await expect(page.getByText("Refreshing report…")).toHaveCount(0);
  expect((await page.locator(".atlas").boundingBox())?.y).toBe(before?.y);
  scope = "b".repeat(64);
  pending = new Promise<void>(resolve=>resume=resolve);
  await page.reload();
  await expect(skeleton).toBeVisible();
  await expect(page.locator(".ranking strong")).toHaveCount(0);
  resume();
  await expect(page.locator(".ranking strong")).toHaveText("128");
});

test("a new tab uses its server snapshot and replaces it with the streamed update",async({page})=>{
  const {sampleDashboard} = await import("../../observability/fixtures/dashboard.mjs");
  const sample = await sampleDashboard(new Request("https://test.invalid/api/analytics/query",{
    method:"POST",body:JSON.stringify({version:1,window:"28d",journey:"narration.start",
      measure:"attempt_counts",filters:[],group_by:[]})
  }));
  const report=await sample.json();
  report.examples=[];
  report.canInspect=false;
  const overview={at:Date.now(),report};
  await page.route("**/",async route=>{
    const response=await route.fetch();
    const content=encodeURIComponent(JSON.stringify({scope:"a".repeat(64),config:{explore:true,defaultWindow:"28d"},overview}));
    await route.fulfill({response,body:(await response.text()).replace("</head>",'<meta name="tpr-dashboard" content="'+content+'"></head>')});
  });
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>release=resolve);
  await page.route("**/api/analytics/query",async route=>{
    expect(route.request().headers()["x-tpr-dashboard"]).toBe("overview");
    await blocked;
    const latest={...report,geography:{...report.geography,active:129}};
    await route.fulfill({contentType:"application/x-ndjson",
      body:JSON.stringify(overview)+"\n"+JSON.stringify({report:latest})+"\n"});
  });
  await page.goto("/");
  await expect(page.locator(".ranking strong")).toHaveText("128");
  release();
  await expect(page.locator(".ranking strong")).toHaveText("129");
});

test("dashboard theme survives a blocked stylesheet on load and reload", async ({page}) => {
  await page.route("**/*.css",route=>route.abort());
  await page.route("**/api/status",route=>route.fulfill({status:503}));
  for (const [index,request] of [()=>page.goto("/"),()=>page.reload()].entries()) {
    const response = await request();
    expect(await response!.text()).toContain("<style data-tpr-theme>");
    await expect(page.locator("html")).toHaveCSS("background-color","rgb(23, 21, 18)");
    const toggle = page.getByRole("switch",{name:"Synthetic data"});
    if (!index) await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked","true");
    await expect(page.locator(".atlas")).toHaveCSS("display","grid");
  }
});

test("live period survives refresh and navigation without saving sample selections",async({page})=>{
  await page.route("**/api/analytics/schema",route=>route.fulfill({json:{explore:true,defaultWindow:"28d"}}));
  await page.route("**/api/analytics/query",async route=>{
    const r=await route.fetch({url:route.request().url()+"?synthetic=1"});
    await route.fulfill({response:r});
  });
  await page.goto("/");
  const period=page.locator(".period select");
  await expect(page.getByRole("button",{name:"28d",exact:true})).toHaveAttribute("aria-pressed","true");
  const week=page.getByRole("button",{name:"7d",exact:true});
  await week.click();
  await expect(week).toBeEnabled();
  await page.getByRole("button",{name:"Reading experience"}).click();
  await expect(period).toHaveValue("7d");
  await page.getByRole("switch").click();
  const hour=page.getByRole("button",{name:"1h",exact:true});
  await hour.click();
  await expect(hour).toHaveAttribute("aria-pressed","true");
  await page.reload();
  await expect(page.getByRole("switch")).toHaveAttribute("aria-checked","true");
  await expect(page.getByRole("table",{name:"Browser retention"})).toBeVisible();
  await page.getByRole("switch").click();
  await page.reload();
  await expect(page.getByRole("switch")).toHaveAttribute("aria-checked","false");
  await expect(week).toHaveAttribute("aria-pressed","true");
  await expect(week).toBeEnabled();
  expect((await page.context().cookies()).find(c=>c.name==="__Host-tpr-period")?.value).toBe("7d");
});

test("document bubbles switch modes, show a selected text and work on a phone",async({page})=>{
  await page.goto("/");
  await page.getByRole("switch", {name:"Synthetic data"}).click();
  const chart=page.getByRole("region",{name:"Document activity"});
  await expect(chart.locator(".doc-node")).toHaveCount(18);
  for(const name of ["Commentaries","Subcommentaries","Other works","Chanting"])
    await expect(chart.locator("svg").getByText(name,{exact:true})).toBeVisible();
  await expect(chart.locator(".doc-detail strong")).toHaveText("2 h 40 min");
  await chart.getByRole("button",{name:"Reading",exact:true}).click();
  await expect(chart.locator(".doc-detail strong")).toHaveText("1 h 42 min");
  await expect(chart.locator(".doc-node")).toHaveCount(17);
  await chart.getByRole("button",{name:"Listening",exact:true}).click();
  await chart.getByRole("button",{name:/Chants · Daily/}).press("Enter");
  await expect(chart.locator(".doc-detail strong")).toHaveText("1 h 46 min");
  await chart.getByRole("button",{name:"Both",exact:true}).click();
  await expect(chart.locator(".doc-detail strong")).toHaveText("1 h 58 min");
  await page.setViewportSize({width:375,height:812});
  await chart.getByLabel("Choose collection").selectOption("0");
  await expect(chart.locator(".doc-node")).toHaveCount(8);
  const picker = chart.getByRole("button",{name:"18 active documents"});
  await picker.click();
  const find = page.getByRole("textbox",{name:"Find a document"});
  await find.fill("analysis");
  await find.press("ArrowDown");
  await page.getByRole("button",{name:/Vbh Book of Analysis/}).press("Enter");
  await expect(picker).toBeFocused();
  await expect(chart.locator(".doc-detail h3")).toHaveText("Book of Analysis");
  await expect(chart.getByLabel("Choose collection")).toHaveValue("2");
});

test("reader count help opens and closes on touch", async ({browser,baseURL}) => {
  const page = await browser.newPage({ baseURL, hasTouch:true, viewport:{width:375,height:812},
    httpCredentials:{username:"admin",password:"test-only-password-for-isolated-local-run"} });
  try {
    await page.goto("/");
    await page.getByRole("switch").tap();
    const help = page.getByRole("button",{name:"How active readers are counted"});
    await help.tap();
    await expect(help).toHaveAttribute("aria-expanded","true");
    await page.getByRole("heading",{name:"Active readers"}).tap();
    await expect(help).toHaveAttribute("aria-expanded","false");
    const targets = page.getByRole("button",{name:"How targets are measured"});
    await targets.tap();
    await expect(page.getByRole("tooltip")).toContainText("Listening continuity");
    await targets.tap();
    await expect(page.getByRole("tooltip")).toBeHidden();
  } finally { await page.close(); }
});

test("recording coverage filters both panes and drills into the library",async({page})=>{
 await page.goto("/");
 await page.getByRole("switch",{name:"Synthetic data"}).click();
 await page.getByRole("button",{name:"Audio experience"}).click();
 const card=page.locator(".rec");
 await expect(card).toContainText("180 of 9,753 documents ready");
 await expect(card.locator(".rec-row")).toHaveCount(10);
 await card.getByText("v1 · Roman").click();
 await expect(card).toContainText("82 of 9,753");
 await expect(card.locator(".rec-row")).toHaveCount(4);
 await card.getByText("v2 · Kannada").click();
 await expect(card).toContainText("126 of 9,753");
 await card.getByText("All versions").click();
 for (const [label,total] of [["Commentaries","1,984"],["Subcommentaries","1,399"],["Other works","72"],["Chanting","9"]]){
   await card.locator(".rec-basket").filter({hasText:new RegExp("^"+label)}).click();
   await expect(card).toContainText("of "+total+" documents ready");
   await card.getByText("All documents").click();
 }
 await card.getByRole("button",{name:/^Suttanta/}).click();
 await card.getByText(/Middle-length discourses/).click();
 await expect(card).toContainText("28 of 152");
 await expect(card.locator(".rec-detail")).toContainText("MN 10");
 await card.locator(".rec-row").filter({hasText:"DN 22"}).click();
 await expect(card.locator(".rec-detail")).toContainText("DN 22");
 await card.getByText("All documents").click();
 for(const width of [320,768,1440]){
   await page.setViewportSize({width,height:950});
   expect(await card.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
 }
});
