const assert = require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const {execFileSync,spawn}=require('node:child_process')
const fs=require('node:fs')
const origin='http://127.0.0.1:8788/api/v1/'
const nonce=randomBytes(5).toString('hex')
const a={username:'android_'+nonce+'_a',password:randomBytes(18).toString('hex')}
const b={username:'android_'+nonce+'_b',password:randomBytes(18).toString('hex')}
async function api(method,path,body,token,expected=[200]){
  const r=await fetch(origin+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})})
  assert.ok(expected.includes(r.status),method+' '+path+' HTTP '+r.status)
  return r.status===204?{}:r.json()
}
async function wait(fn,ms=25000,label='actual App state'){
  const end=Date.now()+ms
  let lastError
  while(Date.now()<end){try{const x=await fn();if(x)return x}catch(e){lastError=e.name}await new Promise(r=>setTimeout(r,500))}
  throw Error('Timed out waiting for '+label+(lastError?' ('+lastError+')':''))
}
async function authPage(u,register){
  const page=await program.reLaunch('/pages/account-access?screen='+(register?5:3))
  const fields=await wait(async()=>{const x=await page.$('input');return x.length===2&&x},25000,'real account form (exactly two fields, not demo registration)')
  console.log('PASS: real '+(register?'registration':'login')+' form displayed')
  await fields[0].input(u.username)
  await fields[1].input(u.password)
  await (await page.$('.submit')).tap()
  await wait(async()=> (await program.currentPage()).path.endsWith('chat-home'),25000,'chat-home after '+(register?'registration':'login'))
  console.log('PASS: Android '+(register?'registration':'login')+' navigated to chat home')
}
let recorder
beforeAll(()=>{
  const dir=process.env.GC_ANDROID_EVIDENCE
  fs.mkdirSync(dir,{recursive:true})
  recorder=spawn('adb',['shell','screenrecord','--time-limit','180','/sdcard/globalchat-native.mp4'],{stdio:'ignore'})
})
afterAll(async()=>{
  try {execFileSync('adb',['shell','pkill','-INT','screenrecord'],{stdio:'ignore'})}catch{}
  if(recorder&&recorder.exitCode===null)await new Promise(resolve=>{recorder.once('exit',resolve);setTimeout(resolve,3000)})
  try{execFileSync('adb',['pull','/sdcard/globalchat-native.mp4',process.env.GC_ANDROID_EVIDENCE+'/globalchat-native.mp4'],{stdio:'ignore'})}catch{}
})
test('real Android registration, login and private chat against isolated Rust backend',async()=>{
  await authPage(a,true)
  a.token=(await api('POST','login',{username:a.username,password:a.password})).access_token
  console.log('PASS: real Rust backend independently authenticated UI-registered account')
  await api('POST','register',{username:b.username,password:b.password},null,[201])
  b.token=(await api('POST','login',{username:b.username,password:b.password})).access_token
  await api('POST','friend-requests',{recipient_id:b.username,message:'Android QA'},a.token,[200,201])
  const request=(await api('GET','friend-requests',null,b.token)).incoming.find(x=>x.username===a.username)
  assert.ok(request)
  await api('POST','friend-requests/'+request.id+'/response',{decision:'accept'},b.token)
  async function send(u,v,body){
    const page=await program.reLaunch('/pages/chat-single?contact='+v.username)
    const composer=await wait(()=>page.$('.composer input'))
    await composer.input(body)
    const button=await wait(()=>page.$('.composer .primary'))
    await button.tap()
    await wait(async()=> (await api('GET','conversations/'+u.username+'/messages?limit=100',null,v.token)).messages.some(m=>m.body===body))
  }
  const msg='android-qa-'+nonce+'-a'
  await send(a,b,msg)
  await authPage(b,false)
  const incoming=await program.reLaunch('/pages/chat-single?contact='+a.username)
  await wait(async()=>JSON.stringify(await incoming.data()).includes(msg))
  await send(b,a,'android-qa-'+nonce+'-b')
  console.log('PASS actual Android registration, login, bidirectional message send and server history')
})
