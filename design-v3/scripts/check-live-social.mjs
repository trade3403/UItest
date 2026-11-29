// Real API only: public HTTPS or explicitly selected isolated loopback runner. No mocked requests or credential output.
import assert from 'node:assert/strict'
import {checkLiveAv} from './check-live-av.mjs'
import {checkLiveAccountUi} from './check-live-account-ui.mjs'
import {checkLiveGroupUi} from './check-live-group-ui.mjs'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../original/apps/globalchat_uniapp/package.json', import.meta.url))
const { chromium } = require('playwright')
const isolated = process.env.GC_ISOLATED_RUNNER === '1'
const record = isolated && process.env.GC_RECORD_VIDEO === '1'
const recordings=[]
const origin = isolated ? 'http://127.0.0.1:8788' : 'https://g.aikissgo.com'
const h5 = 'http://127.0.0.1:4173'
const run = randomBytes(6).toString('hex')
const accounts = ['a','b'].map(s => ({username:'uiqa_'+run+'_'+s,password:randomBytes(24).toString('base64url'),token:null}))
async function api(method,path,body,token,expected=[200]) {
  const res = await fetch(origin+'/api/v1/'+path, {
    method, redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{})
  })
  assert.ok(expected.includes(res.status),method+' '+path.split('?')[0]+' returned HTTP '+res.status)
  if (res.status===204) return {}
  return res.json()
}
const call=(a,method,path,body,expected)=>api(method,path,body,a.token,expected)
const check = (label) => console.log('PASS '+label)
const [a,b]=accounts
let browser
const launch=()=>chromium.launch({channel:'chromium',...(record?{slowMo:150}:{}),args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
async function newPage(name){
  const context=await browser.newContext({viewport:{width:390,height:844},...(record?{recordVideo:{dir:'runner-recordings/raw',size:{width:390,height:844}}}:{})})
  await context.grantPermissions(['microphone','camera'],{origin:h5})
  const page=await context.newPage()
  if(record) recordings.push({context,video:page.video(),name})
  return page
}
try {
  if(record){
    browser=await launch()
    const registration=await newPage('registration')
    await registration.goto(h5+'/#/pages/account-access?screen=5')
    await registration.locator('.field').filter({hasText:'GlobalChat ID'}).locator('input').fill(a.username)
    await registration.locator('.field').filter({hasText:'设置密码'}).locator('input').fill(a.password)
    await registration.waitForTimeout(800)
    const [created,login]=await Promise.all([
      registration.waitForResponse(r=>r.url()===origin+'/api/v1/register'&&r.request().method()==='POST',{timeout:20000}),
      registration.waitForResponse(r=>r.url()===origin+'/api/v1/login'&&r.request().method()==='POST',{timeout:20000}),
      registration.locator('.submit').click({timeout:8000})
    ])
    assert.equal(created.status(),201)
    assert.equal(login.status(),200)
    await registration.locator('.chat-home').waitFor({state:'visible',timeout:20000})
    await registration.waitForTimeout(1600)
    check('recorded actual UI registration and automatic login using disposable account')
    await registration.context().close()
  }
  for(const u of accounts){
    if(!record||u!==a) await api('POST','register',{username:u.username,password:u.password},null,[201])
    const s=await api('POST','login',{username:u.username,password:u.password},null)
    assert.equal(s.username,u.username); assert.match(s.access_token,/^[a-f0-9]{64}$/)
    u.token=s.access_token
    const session=await call(u,'GET','session')
    assert.equal(session.username,u.username)
  }
  check('two isolated real accounts and sessions')
  await call(a,'POST','friend-requests',{recipient_id:b.username,message:'UI QA '+run},[200,201])
  const incoming=(await call(b,'GET','friend-requests')).incoming
  const request=incoming.find(x=>x.username===a.username)
  assert.ok(request,'friend request missing')
  await call(b,'POST','friend-requests/'+request.id+'/response',{decision:'accept'})
  for(const [u,v] of [[a,b],[b,a]]) assert.ok((await call(u,'GET','friends')).friends.some(x=>x.username===v.username))
  check('friend request, acceptance and bilateral friend lists')
  const dm='qa-api-dm-'+run
  const payload={recipient_id:b.username,client_msg_id:'qa-'+run,body:dm}
  const sent=await call(a,'POST','messages',payload,[200,201])
  const duplicate=await call(a,'POST','messages',payload,[200,201])
  assert.ok(Number.isSafeInteger(sent.server_msg_id));assert.equal(duplicate.server_msg_id,sent.server_msg_id)
  assert.equal(duplicate.duplicate_retry,true)
  const reverse='qa-api-reply-'+run
  await call(b,'POST','messages',{recipient_id:a.username,client_msg_id:'qa-reply-'+run,body:reverse},[200,201])
  for(const [u,v] of [[a,b],[b,a]]){
    const history=await call(u,'GET','conversations/'+v.username+'/messages?limit=100')
    assert.equal(history.messages.filter(x=>x.body===dm).length,1)
    assert.ok(history.messages.some(x=>x.body===reverse))
    const list=await call(u,'GET','conversations?limit=100')
    assert.ok(list.conversations.some(x=>x.peer===v.username))
  }
  check('bidirectional direct messages, history, conversation list and idempotency')
  const group=await call(a,'POST','groups',{name:'UI QA '+run},[201])
  await call(b,'POST','group-join-requests',{group_id:group.id},[200,201])
  const join=(await call(a,'GET','group-join-requests')).incoming.find(x=>x.group_id===group.id&&x.username===b.username)
  assert.ok(join,'join request missing')
  await call(a,'POST','group-join-requests/'+join.id+'/response',{decision:'accept'})
  const members=(await call(a,'GET','groups/'+group.id+'/members')).members
  assert.ok(members.some(x=>x.username===b.username))
  for(const [u,s] of [[a,'a'],[b,'b']]) await call(u,'POST','groups/'+group.id+'/messages',{client_msg_id:'qa-group-'+run+s,body:'qa-group-'+run+s},[200,201])
  for(const u of accounts){
    assert.ok((await call(u,'GET','groups')).groups.some(x=>x.id===group.id))
    const history=await call(u,'GET','groups/'+group.id+'/messages?limit=100')
    for(const s of ['a','b']) assert.ok(history.messages.some(x=>x.body==='qa-group-'+run+s))
  }
  check('group creation, join approval, membership and two-way group history')
  if(!browser) browser=await launch()
  const pages=[]
  for(const u of accounts){
    const page=await newPage(u===a?'account-a':'account-b')
    await page.goto(h5+'/#/pages/account-access?screen=3')
    const field=label=>page.locator('.field').filter({hasText:label}).locator('input')
    await field('GlobalChat ID').fill(u.username)
    await field('登录密码').fill(u.password)
    const [login]=await Promise.all([
      page.waitForResponse(r=>r.url()===origin+'/api/v1/login'&&r.request().method()==='POST',{timeout:20000}),
      page.locator('.submit').click({timeout:8000})
    ])
    assert.equal(login.status(),200)
    await page.locator('.chat-home').waitFor({state:'visible',timeout:20000})
    pages.push(page)
  }
  check('real H5 login in two browser contexts (CORS enforced)')
  for(const [i,page] of pages.entries()){
    await page.goto(h5+'/#/pages/chat-single?contact='+accounts[1-i].username)
    await page.getByText(dm,{exact:true}).first().waitFor({state:'visible',timeout:20000})
  }
  for(const [i,page] of pages.entries()){
    const message='qa-h5-'+run+'-'+i
    // UniApp renders <button> as a custom uni-button on H5, so use the
    // explicit composer selector instead of assuming an implicit ARIA role.
    const composer = page.locator('.composer input')
    const send = page.locator('.composer .primary[aria-label="发送"]')
    const traffic = []
    const onRequest = r => { if (r.url().startsWith(origin+'/api/v1/messages')) traffic.push('request '+r.method()) }
    const onResponse = r => { if (r.url().startsWith(origin+'/api/v1/messages')) traffic.push('response '+r.status()) }
    const onFailed = r => { if (r.url().startsWith(origin+'/api/v1/messages')) traffic.push('request failed') }
    page.on('request', onRequest); page.on('response', onResponse); page.on('requestfailed', onFailed)
    try {
      await composer.fill(message)
      await send.waitFor({state:'visible',timeout:8000})
      console.log('H5 composer ready for sender',i)
      // Observe both promises together so a locator failure is not masked by
      // an unhandled network timeout. Never retry a potentially committed send.
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.url()===origin+'/api/v1/messages'&&r.request().method()==='POST',{timeout:20000}),
        send.click({timeout:8000})
      ])
      assert.ok([200,201].includes(response.status()),'send returned HTTP '+response.status())
      console.log('H5 send confirmed for sender',i)
    } catch(error) {
      console.log('H5 send diagnostics',JSON.stringify({
        sender:i, traffic,
        composerCount:await composer.count(),
        sendCount:await send.count(),
        draftMatches:await composer.inputValue().then(v=>v===message).catch(()=>false),
        toast:await page.locator('uni-toast .uni-toast__content').count()
      }))
      throw error
    } finally {
      page.off('request',onRequest); page.off('response',onResponse); page.off('requestfailed',onFailed)
    }
    await pages[1-i].getByText(message,{exact:true}).first().waitFor({state:'visible',timeout:20000})
  }
  for(const page of pages){
    await page.reload()
    for(const i of [0,1]) await page.getByText('qa-h5-'+run+'-'+i,{exact:true}).first().waitFor({state:'visible',timeout:20000})
  }
  check('real H5 two-way send, receive and reload history')
  // Real API attachment round trips with deterministic, non-personal fixtures.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=','base64')
  const wav=Buffer.alloc(44+16000)
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
  wav.write('data',36);wav.writeUInt32LE(16000,40)
  for(let n=0;n<8000;n++) wav.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*440*n/8000)),44+2*n)
  const fixtures=[
    {kind:'image',filename:'qa-'+run+'.png',type:'image/png',bytes:png,from:a,to:b},
    {kind:'file',filename:'qa-'+run+'.txt',type:'text/plain',bytes:Buffer.from('GlobalChat QA '+run),from:b,to:a},
    {kind:'voice',filename:'qa-'+run+'.wav',type:'audio/wav',bytes:wav,from:a,to:b}
  ]
  for(const item of fixtures){
    const uploaded=await fetch(origin+'/api/v1/attachments?kind='+item.kind+'&filename='+encodeURIComponent(item.filename),{
      method:'POST',headers:{Authorization:'Bearer '+item.from.token,'Content-Type':item.type},
      body:item.bytes,signal:AbortSignal.timeout(15000),redirect:'error'
    })
    assert.equal(uploaded.status,201,item.kind+' upload HTTP '+uploaded.status)
    const meta=await uploaded.json()
    assert.equal(meta.kind,item.kind);assert.equal(meta.size_bytes,item.bytes.length)
    await call(item.from,'POST','messages',{recipient_id:item.to.username,client_msg_id:'qa-media-'+run+'-'+item.kind,body:'',attachment_id:meta.id},[200,201])
    const history=await call(item.to,'GET','conversations/'+item.from.username+'/messages?limit=100')
    assert.ok(history.messages.some(x=>x.attachment?.id===meta.id),'recipient history missing attachment')
    const received=await fetch(origin+'/api/v1/attachments/'+meta.id,{
      headers:{Authorization:'Bearer '+item.to.token},signal:AbortSignal.timeout(15000),redirect:'error'
    })
    assert.equal(received.status,200)
    assert.ok(Buffer.from(await received.arrayBuffer()).equals(item.bytes),'attachment byte mismatch')
    check('real '+item.kind+' upload, send, recipient history and download byte integrity')
  }
  for(const page of pages){
    await page.reload()
    for(const selector of ['.real-media-photo','.real-media-file','.real-media-voice']){
      await page.locator(selector).first().waitFor({state:'visible',timeout:20000})
    }
  }
  check('H5 image, file and voice attachment rendering after reload')
  if(process.env.GC_UI_INTEGRATION==='1') {
    await checkLiveAccountUi({pages,accounts,origin,call,check,run,dm})
    await checkLiveGroupUi({pages,accounts,origin,call,check,run,group,dm})
    if(isolated) await checkLiveAv({pages,accounts,origin,call,check})
  }
  else await checkLiveAv({pages,accounts,origin,call,check})

}finally{
  if(record){
    for(const item of recordings){
      await item.context.close()
      await item.video.saveAs('runner-recordings/'+item.name+'.webm')
    }
  }
  if(browser) await browser.close()
  for(const u of accounts) if(u.token){
    try {await call(u,'POST','logout',{},[200,204])} catch {console.error('QA API session logout failed');process.exitCode=1}
  }
}
