// Real HTTPS only. No intercepted requests, no mock data, no credential output.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../original/apps/globalchat_uniapp/package.json', import.meta.url))
const { chromium } = require('playwright')
const origin = 'https://g.aikissgo.com'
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
try {
  for(const u of accounts){
    await api('POST','register',{username:u.username,password:u.password},null,[201])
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
  browser=await chromium.launch()
  const pages=[]
  for(const u of accounts){
    const context=await browser.newContext({viewport:{width:390,height:844}})
    const page=await context.newPage()
    await page.goto(h5+'/#/pages/account-access?screen=3')
    const field=label=>page.locator('.field').filter({hasText:label}).locator('input')
    await field('GlobalChat ID').fill(u.username)
    await field('登录密码').fill(u.password)
    const login=page.waitForResponse(r=>r.url()===origin+'/api/v1/login'&&r.request().method()==='POST',{timeout:20000})
    await page.locator('.submit').click()
    assert.equal((await login).status(),200)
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
    await page.locator('.composer input').fill(message)
    const response=page.waitForResponse(r=>r.url()===origin+'/api/v1/messages'&&r.request().method()==='POST',{timeout:20000})
    await page.getByRole('button',{name:'发送',exact:true}).click()
    assert.ok([200,201].includes((await response).status()))
    await pages[1-i].getByText(message,{exact:true}).first().waitFor({state:'visible',timeout:20000})
  }
  for(const page of pages){
    await page.reload()
    for(const i of [0,1]) await page.getByText('qa-h5-'+run+'-'+i,{exact:true}).first().waitFor({state:'visible',timeout:20000})
  }
  check('real H5 two-way send, receive and reload history')
}finally{
  if(browser) await browser.close()
  for(const u of accounts) if(u.token){
    try {await call(u,'POST','logout',{},[200,204])} catch {console.error('QA API session logout failed');process.exitCode=1}
  }
}
