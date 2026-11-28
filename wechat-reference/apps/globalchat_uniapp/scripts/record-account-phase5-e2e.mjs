#!/usr/bin/env node
/** Real 73-screen Chromium UI interacting with the real local HTTPS Rust/SQLite gateway. */
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import path from 'node:path'
import {mkdir,stat,writeFile} from 'node:fs/promises'
const origin=process.env.TEST_ORIGIN,rust=process.env.TEST_RUST_BASE
assert.ok(origin?.startsWith('https://127.0.0.1:'))
assert.ok(rust?.startsWith('http://127.0.0.1:'))
const out=path.resolve('test-results/recordings')
await mkdir(out,{recursive:true})
const password='account-phase-five-browser-2026'
const newPassword='account-phase-five-changed-2026'
let browser,ctx,page,problem=''
const steps=[]
async function api(url,token,data,method){
  const response=await fetch(rust+url,{method:method||(data===undefined?'GET':'POST'),
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(data===undefined?{}:{body:JSON.stringify(data)})})
  const body=await response.json().catch(()=>({}))
  if(!response.ok)throw new Error('Rust '+response.status+' '+url+' '+JSON.stringify(body))
  return body
}
async function eventually(check,label){
  for(let i=0;i<40;i++){
    if(await check())return
    await page.waitForTimeout(150)
  }
  throw new Error('Timed out waiting for real Rust result: '+label)
}
async function snap(label){
  await page.screenshot({path:path.join(out,'phase5-'+label+'.png'),fullPage:true,animations:'disabled'})
  steps.push(label)
}
async function goMe(){
  // Only top-level chat-home has an accessible nav-tab label.
  await page.locator('.nav-tab[aria-label="我"]').click()
  await page.getByText('ID · alice').waitFor({timeout:12000})
}
async function back(){
  await page.locator('.top [aria-label="返回"]').click()
}
try{
  const tokens={}
  for(const user of ['alice','bob','carol']){
    const identity={username:user,password}
    await api('/api/v1/register',undefined,identity)
    tokens[user]=(await api('/api/v1/login',undefined,identity)).access_token
  }
  const friend=(await api('/api/v1/friend-requests',tokens.bob,{recipient_id:'alice',message:'friend test'})).id
  await api('/api/v1/friend-requests/'+friend+'/response',tokens.alice,{decision:'accept'})
  const moment=(await api('/api/v1/moments',tokens.bob,
    {body:'第五阶段好友朋友圈收藏测试',image_ids:[]})).id
  const dm=(await api('/api/v1/messages',tokens.bob,{
    recipient_id:'alice',client_msg_id:'phase5-browser-dm',body:'跨设备收藏的真实私聊消息'})).server_msg_id
  browser=await chromium.launch({headless:true,args:['--no-sandbox']})
  ctx=await browser.newContext({ignoreHTTPSErrors:true,locale:'zh-CN',
    viewport:{width:390,height:844},recordVideo:{dir:out,size:{width:390,height:844}}})
  page=await ctx.newPage()
  await page.goto(origin+'/#/pages/account-access?screen=3')
  await page.locator('.fields .field input').nth(0).fill('alice')
  await page.locator('.fields .field input').nth(1).fill(password)
  await page.locator('.primary.submit').click()
  await page.locator('.nav-tab[aria-label="朋友圈"]').waitFor({timeout:15000})
  await page.locator('.nav-tab[aria-label="朋友圈"]').click()
  await page.getByText('第五阶段好友朋友圈收藏测试').waitFor({timeout:12000})
  await page.locator('[aria-label="收藏朋友圈 '+moment+'"]').click()
  await snap('01-moment-saved')
  await eventually(async()=>(await api('/api/v1/favorites',tokens.alice)).favorites.length===1,'saved favorite')
  await page.locator('.bottom-nav uni-button').last().click()
  await page.getByText('ID · alice').waitFor({timeout:12000})
  await page.locator('.list-row').filter({hasText:'我的收藏'}).click()
  await page.getByText('第五阶段好友朋友圈收藏测试').waitFor({timeout:12000})
  await snap('02-real-favorites-list')
  const card=page.locator('.favorite-entry').filter({hasText:'第五阶段好友朋友圈收藏测试'})
  await card.locator('uni-button').filter({hasText:'取消收藏'}).click()
  await page.getByText('暂无收藏，打开聊天或朋友圈点击“收藏”即可保存').waitFor({timeout:12000})
  await snap('03-unsaved')
  assert.equal((await api('/api/v1/favorites',tokens.alice)).favorites.length,0)
  await back()
  await page.getByText('ID · alice').waitFor({timeout:12000})
  await page.locator('.list-row').filter({hasText:'设置'}).click()
  await page.locator('.list-row').filter({hasText:'通知设置'}).click()
  await page.locator('.phase5-toggle').filter({hasText:'新的好友申请实时提醒'}).click()
  await eventually(async()=>!(await api('/api/v1/account/preferences',tokens.alice)).notify_friend_requests,'friend alert setting')
  await page.locator('.phase5-toggle').filter({hasText:'群聊邀请实时提醒'}).click()
  await eventually(async()=>!(await api('/api/v1/account/preferences',tokens.alice)).notify_group_invites,'group invite alert setting')
  const p1=await api('/api/v1/account/preferences',tokens.alice)
  assert.equal(p1.notify_friend_requests,false)
  assert.equal(p1.notify_group_invites,false)
  await snap('04-server-notification-preferences')
  await back()
  await page.locator('.list-row').filter({hasText:'隐私设置'}).click()
  await page.locator('.phase5-toggle').filter({hasText:'允许其他人申请添加我为好友'}).click()
  await eventually(async()=>!(await api('/api/v1/account/preferences',tokens.alice)).allow_friend_requests,'friend request privacy')
  const blocked=await fetch(rust+'/api/v1/friend-requests',{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+tokens.carol},
    body:JSON.stringify({recipient_id:'alice',message:'should fail'})})
  assert.equal(blocked.status,403)
  await snap('05-privacy-enforced')
  await back()
  await page.locator('.list-row').filter({hasText:'账号与安全'}).click()
  await page.locator('.phase5-line').filter({hasText:'管理登录会话与其他设备'}).click()
  await page.getByText('登录设备会话',{exact:true}).waitFor({timeout:12000})
  await page.getByText('其他设备会话').first().waitFor({timeout:12000})
  await snap('06-real-sessions')
  const other=page.locator('.phase5-device').filter({hasText:'其他设备会话'})
  await other.locator('uni-button').filter({hasText:'撤销'}).click()
  await page.locator('.uni-modal__btn_primary').click()
  await page.getByText('其他设备会话').waitFor({state:'detached',timeout:12000})
  const revoked=await fetch(rust+'/api/v1/session',{headers:{Authorization:'Bearer '+tokens.alice}})
  assert.equal(revoked.status,401)
  await snap('07-remote-session-revoked')
  await back()
  await page.locator('.phase5-fields input').nth(0).fill(password)
  await page.locator('.phase5-fields input').nth(1).fill(newPassword)
  await page.locator('.phase5-fields input').nth(2).fill(newPassword)
  await page.locator('.phase5-body .primary').click()
  // Argon2 verifies and rehashes the password asynchronously on the real Rust service.
  // The UI clears all three fields only after the authenticated server confirms success.
  await page.waitForFunction(() => {
    const fields=Array.from(document.querySelectorAll('.phase5-fields input'))
    return fields.length===3 && fields.every(input=>input.value==='')
  },null,{timeout:25000})
  const fresh=(await api('/api/v1/login',undefined,{username:'alice',password:newPassword})).access_token
  assert.ok(fresh.length===64)
  const wrong=await fetch(rust+'/api/v1/login',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'alice',password})})
  assert.equal(wrong.status,401)
  await snap('08-real-password-changed')
  assert.equal((await api('/api/v1/favorites',fresh)).favorites.length,0)
  console.log('PASS: real Moment saved/unsaved, server settings, friend request denial, session revocation, password change')
} catch(error){
  problem=error?.stack||String(error)
  console.error(problem)
  if(page)await page.screenshot({path:path.join(out,'phase5-failure.png'),fullPage:true}).catch(()=>{})
} finally {
  try{
    const video=page?.video()
    await ctx?.close()
    if(video)await video.saveAs(path.join(out,'globalchat-phase5-account.webm'))
  }catch(error){problem+='\nvideo: '+String(error)}
  await browser?.close().catch(()=>{})
  const videoFile=path.join(out,'globalchat-phase5-account.webm')
  let size=0
  try{size=(await stat(videoFile)).size}catch{}
  await writeFile(path.join(out,'phase5-e2e-summary.json'),
    JSON.stringify({result:problem?'FAIL':'PASS',steps,video_bytes:size,problem,
      note:'Actual 73-screen H5 Chromium and temporary TLS Rust/SQLite, not Android/iOS hardware.'},null,2))
}
if(problem)process.exitCode=1
