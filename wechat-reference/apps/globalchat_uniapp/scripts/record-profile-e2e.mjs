#!/usr/bin/env node
/** Real Chromium user actions against the actual 73-screen H5 product and Rust/SQLite. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import path from 'node:path'
import { mkdir, stat, writeFile } from 'node:fs/promises'

const origin = process.env.TEST_ORIGIN
const rust = process.env.TEST_RUST_BASE
assert.ok(origin?.startsWith('https://127.0.0.1:'))
assert.ok(rust?.startsWith('http://127.0.0.1:'))
const output = path.resolve('test-results/recordings')
await mkdir(output,{recursive:true})
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B4HkAAAAASUVORK5CYII=','base64')
const password='profile-browser-password-2026'
const steps=[]
const errors=[]
let browser,ctx,page
let problem=''
async function api(endpoint,token,body,method) {
  const res = await fetch(rust + endpoint,{method:method|| (body===undefined?'GET':'POST'),
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})})
  const data=await res.json().catch(()=>({}))
  if(!res.ok)throw new Error('Rust '+res.status+' '+endpoint+' '+JSON.stringify(data))
  return data
}
async function screenshot(name) {
  await page.screenshot({path:path.join(output,'profile-'+name+'.png'),fullPage:true,animations:'disabled'})
  steps.push(name)
}
async function loginAlice() {
  await page.goto(origin+'/#/pages/account-access?screen=3',{waitUntil:'domcontentloaded'})
  await page.locator('.fields .field input').nth(0).fill('alice')
  await page.locator('.fields .field input').nth(1).fill(password)
  await page.locator('.primary.submit').click()
  await page.locator('.nav-tab[aria-label="我"]').waitFor({timeout:15000})
  await page.locator('.nav-tab[aria-label="我"]').click()
  await page.getByText('ID · alice').waitFor({timeout:15000})
}
try {
  const tokens={}
  for(const user of ['alice','bob','carol']){
    const auth={username:user,password}
    await api('/api/v1/register',undefined,auth)
    tokens[user]=(await api('/api/v1/login',undefined,auth)).access_token
  }
  const invitation=(await api('/api/v1/friend-requests',tokens.bob,
    {recipient_id:'alice',message:'My profile automated friend'})).id
  await api('/api/v1/friend-requests/'+invitation+'/response',tokens.alice,{decision:'accept'})
  await api('/api/v1/groups',tokens.alice,{name:'My profile room'})
  await api('/api/v1/moments',tokens.alice,{body:'我发布的朋友圈资料页验收',image_ids:[]})
  await api('/api/v1/moments',tokens.bob,{body:'Bob 的另一条朋友圈，不应出现在我的朋友圈',image_ids:[]})
  browser=await chromium.launch({headless:true,args:['--no-sandbox']})
  ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844},
    locale:'zh-CN',recordVideo:{dir:output,size:{width:390,height:844}}})
  page=await ctx.newPage()
  page.on('pageerror',e=>errors.push('JS '+e.message))
  page.on('response',r=>{
    if(r.url().includes('/api/v1/')&&r.status()>=400)
      errors.push('HTTP '+r.status()+' '+new URL(r.url()).pathname)
  })
  await loginAlice()
  await page.locator('.profile-stats').getByText('好友').waitFor({timeout:10000})
  // The real Rust profile fetch is asynchronous after page navigation.
  // Wait for its first *server-derived* count, not merely for the placeholder.
  await page.locator('.profile-stats').getByText('1',{exact:true}).first().waitFor({timeout:15000})
  const stats=await page.locator('.profile-stats').innerText()
  assert.ok(stats.includes('1')&&stats.includes('好友')&&stats.includes('群聊')&&stats.includes('朋友圈'),stats)
  await screenshot('01-real-me-counts')
  await page.locator('.profile-top [aria-label="编辑个人资料"]').click()
  await page.locator('.edit-fields input:not([type="file"])').nth(0).fill('Alice 山风')
  await page.locator('.edit-fields input:not([type="file"])').nth(1).fill('跨设备资料同步已启用')
  await page.locator('.edit-fields input:not([type="file"])').nth(2).fill('Tokyo')
  const avatar=page.locator('.avatar-edit input[type="file"]')
  await avatar.waitFor({state:'attached',timeout:10000})
  await avatar.setInputFiles({name:'profile.png',mimeType:'image/png',buffer:png})
  await page.waitForTimeout(350)
  await screenshot('02-edit-avatar-and-profile')
  await page.getByRole('button',{name:'保存到服务器'}).click()
  await page.getByText('Alice 山风',{exact:true}).waitFor({timeout:20000})
  await page.getByText('跨设备资料同步已启用').waitFor({timeout:20000})
  await screenshot('03-saved-on-server')
  const saved=await api('/api/v1/profile/me',tokens.alice)
  assert.equal(saved.display_name,'Alice 山风')
  assert.equal(saved.region,'Tokyo')
  assert.equal(saved.stats.friends,1)
  assert.equal(saved.stats.groups,1)
  assert.equal(saved.stats.moments,1)
  assert.equal(saved.avatar.kind,'image')
  await page.locator('[aria-label="我的朋友圈"]').click()
  await page.getByText('我发布的朋友圈资料页验收').waitFor({timeout:12000})
  await page.getByText('我的朋友圈',{exact:true}).first().waitFor({timeout:12000})
  assert.equal(await page.getByText('Bob 的另一条朋友圈，不应出现在我的朋友圈').count(),0)
  await screenshot('04-my-moments-only')
  const mine=await api('/api/v1/moments?mine=1',tokens.alice)
  assert.equal(mine.moments.length,1)
  await page.locator('[aria-label="返回个人中心"]').click()
  await page.getByText('ID · alice').waitFor({timeout:12000})
  await page.locator('[aria-label="退出当前登录账号"]').click()
  const confirm=page.locator('.uni-modal__btn_primary')
  await confirm.waitFor({state:'visible',timeout:10000})
  await confirm.click()
  await page.locator('.nav-tab[aria-label="我"]').waitFor({timeout:15000})
  await page.locator('.nav-tab[aria-label="我"]').click()
  await page.getByText('尚未登录').waitFor({timeout:12000})
  await screenshot('05-after-logout')
  await loginAlice()
  await page.getByText('Alice 山风',{exact:true}).waitFor({timeout:16000})
  await page.getByText('跨设备资料同步已启用').waitFor({timeout:16000})
  await screenshot('06-profile-after-new-login')
  console.log('PASS: real Me navigation, SQLite stats, native avatar upload, saved bio, own Moments, logout, new login persistence')
} catch(e) {
  problem=e?.stack||String(e)
  console.error(problem)
  if(page)await page.screenshot({path:path.join(output,'profile-failure.png'),fullPage:true}).catch(()=>{})
} finally {
  let video
  try {
    video=page?.video()
    await ctx?.close()
    if(video)await video.saveAs(path.join(output,'globalchat-profile-alice.webm'))
  }catch(e){problem+='\nvideo failure: '+String(e)}
  await browser?.close().catch(()=>{})
  let videoBytes=0
  try{videoBytes=(await stat(path.join(output,'globalchat-profile-alice.webm'))).size}catch{}
  await writeFile(path.join(output,'profile-e2e-summary.json'),JSON.stringify({
    result:problem?'FAIL':'PASS',steps,videoBytes,errors,problem,
    note:'Real H5 mobile Chromium and local TLS Rust/SQLite; not physical Android or iOS.',
  },null,2))
}
if(problem)process.exitCode=1
