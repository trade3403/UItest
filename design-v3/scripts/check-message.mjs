import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
const require = createRequire(new URL('../.app/package.json', import.meta.url))
const { chromium } = require('playwright')
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
const browser = await chromium.launch({
  ...(executablePath ? { executablePath, args: ['--no-sandbox'] } : {}),
})
const dir = new URL('../.app/message-evidence/', import.meta.url)
await mkdir(dir, { recursive: true })
const report = []
try {
  for (const [width,height] of [[320,780],[375,812],[390,844],[414,896],[768,1024]]) {
    const page = await browser.newPage({ viewport:{width,height}, deviceScaleFactor:width===390?3:1, isMobile:width<641, hasTouch:true })
    const errors=[]
    page.on('pageerror', e=>errors.push(String(e)))
    await page.goto('http://127.0.0.1:4173/#/pages/chat-home?preview=1')
    await page.locator('.chat-row').first().waitFor()
    assert.equal(await page.locator('.chat-row').count(),6)
    assert.equal(await page.locator('.preview-status, .preview-home').count(),0)
    const metrics=await page.evaluate(()=>{
      const row=document.querySelector('.chat-row'), css=s=>getComputedStyle(document.querySelector(s)), rect=s=>document.querySelector(s).getBoundingClientRect()
      return {viewport:innerWidth,scroll:document.documentElement.scrollWidth,row:row.getBoundingClientRect().height,title:css('.brand-title').fontSize,name:css('.chat-title').fontSize,summary:css('.chat-preview').fontSize,time:css('.time').fontSize,avatar:rect('.avatar-wrap').width,target:rect('.tool-button').width,overflow:[...document.querySelectorAll('.chat-row,.toolbar,.bottom-nav')].some(x=>x.getBoundingClientRect().right>innerWidth+.5)}
    })
    assert.equal(metrics.viewport,width); assert.ok(metrics.scroll<=width); assert.ok(!metrics.overflow)
    assert.equal(metrics.title,'24px'); assert.equal(metrics.name,'17px'); assert.equal(metrics.summary,'14px'); assert.equal(metrics.time,'12px')
    assert.equal(metrics.avatar,48); assert.ok(metrics.row>=80); assert.ok(metrics.target>=44)
    await page.screenshot({path:new URL('home-'+width+'.png',dir).pathname})
    await page.locator('.more-button').click()
    await page.locator('.sheet').waitFor()
    const menu = page.locator('.sheet').getByRole('button')
    assert.equal(await menu.count(),8)
    if(width===390) await page.screenshot({path:new URL('menu-390.png',dir).pathname})
    await menu.last().click()
    await page.locator('.search-button').click()
    await page.waitForURL('**/pages/chat-directory?mode=search')
    assert.deepEqual(errors,[])
    report.push({width,height,dpr:width===390?3:1,metrics,menu:true,search:true})
    await page.close()
  }
} finally {
  await writeFile(new URL('browser-report.json',dir),JSON.stringify(report,null,2))
  await browser.close()
}
