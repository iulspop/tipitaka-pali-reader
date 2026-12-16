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
 await page.route("**/api/coverage",route=>{
 checks++
 return route.fulfill({json:{rows:[{edition,revision,label:"Daily Chanting",document:"daily",total:3,available:1,firstGap:2,seconds:120}],next:null}})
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
