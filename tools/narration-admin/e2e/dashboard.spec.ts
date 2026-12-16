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
