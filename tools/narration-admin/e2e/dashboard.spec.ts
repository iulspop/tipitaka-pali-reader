import {test,expect} from '@playwright/test'
test('private page, operator controls and no horizontal page overflow',async({page,baseURL})=>{
 expect((await fetch(baseURL+'/api/status')).status).toBe(401)
 const config={capacity:1,enabled:1,budget:null,observed:null,resume:0}
 await page.route('**/api/status',route=>route.fulfill({json:{config,releases:{pending:2,overdue:1},plans:25757,documents:{},counts:[{state:'waiting',n:3}],attempts:[],legacy:[{n:3,failure:'provider_524_unknown',chars:28083}]}}))
 await page.route('**/api/configure',route=>{
   Object.assign(config,route.request().postDataJSON())
   return route.fulfill({json:config})
 })
 await page.goto('/')
 await expect(page.getByText(/Publication overdue · 1/)).toBeVisible()
 await expect(page.getByText('28,083')).toBeVisible()
 await expect(page.getByLabel('Provider slots')).toHaveAttribute('max','5')
 await page.getByLabel('Provider slots').fill('2')
 await page.getByText('Save limits').click()
 await expect(page.getByRole('status')).toHaveText('Saved')
 expect(config.capacity).toBe(2)
 page.once('dialog',d=>d.accept())
 await page.getByText('Pause paid work').click()
 await expect(page.getByText('Resume paid work')).toBeVisible()
 await page.setViewportSize({width:375,height:800})
 expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375)
})

test("checks coverage on demand and retries only an expired publication",async ({page})=>{
 const edition="a".repeat(64), revision="b".repeat(64)
 const overdue={doc:edition,token:"saved",due:123,draft:true,group:3}
 const requests:unknown[]=[]
 let checks=0
 await page.route("**/api/status",route=>route.fulfill({json:{config:{capacity:1,enabled:0},plans:1,documents:{[edition]:revision},counts:[],attempts:[],legacy:[],overduePublications:requests.length?[]:[overdue]}}))
 await page.route("**/api/coverage?*",route=>{
 checks++
 return route.fulfill({json:{rows:[{edition,revision,label:"Daily Chanting",document:"daily",total:3,available:2,runs:[{first:1,last:1,seconds:60},{first:3,last:3,seconds:60}],firstGap:2,prefixSeconds:59.8,seconds:120}],next:null}})
 })
 await page.route("**/api/review",route=>route.fulfill({json:{document:"daily",entries:[[{asset:"a",seconds:120}],[],[]]}}))
 await page.route("**/api/republish",route=>{
   requests.push(route.request().postDataJSON())
   return route.fulfill({json:{ok:true}})
 })
 await page.goto("/")
 await expect(page.getByText(/Private draft · a/)).toBeVisible()
 expect(checks).toBe(0)
 page.once("dialog",d=>d.dismiss())
 await page.getByText("Retry publication").click()
 expect(requests).toHaveLength(0)
 page.once("dialog",d=>d.accept())
 await page.getByText("Retry publication").click()
 await expect(page.getByText("Publication queued")).toBeVisible()
 expect(requests).toEqual([{token:"saved",due:123}])
 await page.getByText("Check coverage").click()
 await expect(page.getByText(/2.0 bilingual minutes/)).toBeVisible()
 const cells = page.getByRole("row").filter({hasText:"Daily Chanting"}).getByRole("cell")
 await expect(cells.nth(2)).toHaveText("1:00")
 await expect(cells.nth(3)).toHaveText("2:00")
 await expect(cells.nth(4)).toHaveText("2")
 await page.getByRole("button",{name:"Daily Chanting"}).click()
 await expect(page.getByText("daily · 1 of 3 groups available")).toBeVisible()
 await expect(page.getByLabel("Edition",{exact:false}).first()).toHaveValue(edition)
 await page.setViewportSize({width:375,height:800})
 expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375)
})

test("distinguishes depleted credits from recovery and operator pause",async({page})=>{
 const config={capacity:3,enabled:1,budget:null,observed:5,resume:Date.now()+300000,hold:"credits"}
 await page.route("**/api/status",route=>route.fulfill({json:{config,plans:1,documents:{},counts:[],attempts:[],legacy:[]}}))
 await page.goto("/")
 await expect(page.getByText("Provider cooldown",{exact:true})).toBeVisible()
 await expect(page.getByRole("alert").filter({hasText:"insufficient credits"})).toContainText("Saved audio remains available")
 config.resume=Date.now()-1
 await page.reload()
 await expect(page.getByText("Checking recovery on demand")).toBeVisible()
 await expect(page.getByText(/one new request can run/)).toBeVisible()
 config.enabled=0
 await page.reload()
 await expect(page.getByText("Generation paused",{exact:true})).toBeVisible()
})

test("shared queue outcomes are visible without opt-in playback reports",async({page})=>{
  await page.route("**/api/status",route=>route.fulfill({json:{
    config:{capacity:1,enabled:1,budget:null},plans:1,documents:{},counts:[],attempts:[],legacy:[],playback:{},
    admissions:[
      {intent:"stall",admitted:40,p95:17,expired:2,cleared:4},
      {intent:"start",admitted:0,p95:null,expired:5,cleared:0},
      {intent:"prefetch",admitted:1,p95:601,expired:0,cleared:1},
    ],
  }}));
  await page.goto("/");
  const table=page.getByRole("table",{name:"Generation queue"});
  await expect(table.getByRole("row").nth(1).getByRole("cell")).toHaveText(["Playback waiting","40","17 s","2","4"]);
  await expect(table.getByRole("row").nth(2).getByRole("cell")).toHaveText(["New starts","0","—","5","0"]);
  await expect(table.getByText(">10 min")).toBeVisible();
  await expect(page.getByText("No playback reports yet.")).toBeVisible();
  await page.setViewportSize({width:375,height:800});
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375);
});

test("current long waits stay distinct from admitted jobs", async ({page})=>{
  await page.route("**/api/status",route=>route.fulfill({json:{
    config:{capacity:1,enabled:1,budget:null},plans:1,documents:{},counts:[{state:"offered",n:1,oldest:0}],attempts:[],legacy:[],
    overlapWaits:1,
    backlog:[
      {intent:"stall",pending:1,oldestSeconds:721,overTen:1},
      {intent:"start",pending:0,oldestSeconds:null,overTen:0},
      {intent:"prefetch",pending:0,oldestSeconds:null,overTen:0},
    ],
    admissions:[
      {intent:"stall",admitted:100,p95:30,expired:2,cleared:4,overTen:1},
      {intent:"start",admitted:10,p95:780,expired:0,cleared:0,overTen:3},
      {intent:"prefetch",admitted:1,p95:601,expired:0,cleared:0,overTen:1},
    ],
  }}));
  await page.goto("/");
  expect(await page.getByText(/waiting for a shared passage/).innerText()).toContain("1 job is waiting for a shared passage");
  const live=page.getByRole("table",{name:"Waiting now"});
  await expect(live.getByRole("row").nth(1).getByRole("cell")).toHaveText(["Playback waiting","1","12 min 1 s","1"]);
  await expect(live.getByRole("row").nth(2).getByRole("cell")).toHaveText(["New starts","0","—","0"]);
  const history=page.getByRole("table",{name:"Generation queue"});
  await expect(history.getByRole("row").nth(1).getByRole("cell")).toHaveText(["Playback waiting","100","30 s","1","2","4"]);
  await expect(history.getByRole("row").nth(2).getByRole("cell")).toHaveText(["New starts","10","13 min","3","0","0"]);
  await expect(history.getByText(">10 min")).toBeVisible();
  await expect(page.getByRole("alert", {name: "Generation queue pressure"})).toContainText("Oldest wait 12 min 1 s");
  await page.setViewportSize({width:375,height:800});
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(375);
});

test("queue pressure explains active signals without inventing a speed", async ({
  page,
}) => {
  await page.route("**/api/status", (r) =>
    r.fulfill({
      json: {
        config: { capacity: 1, enabled: 1 },
        documents: {},
        plans: 1,
        counts: [],
        attempts: [],
        legacy: [],
        pressure: {
          stressed: true,
          reasons: ["age", "stalls"],
          samples: 2,
          speed: null,
          demand: 0,
        },
      },
    }),
  );
  await page.goto("/");
  const alert = page.getByRole("alert", {name: "Generation queue pressure"});
  await expect(alert).toContainText("over 15 seconds");
  await expect(alert).toContainText("transitions stalled");
  await expect(alert).not.toContainText("80%");
  await expect(page.getByText(/Recent generation speed unknown/)).toContainText(
    "2 timed recordings",
  );
});
