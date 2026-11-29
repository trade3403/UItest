const assert = require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const {execFileSync,spawn}=require('node:child_process')
const fs=require('node:fs')
const http=require('node:http')
const origin='http://127.0.0.1:8788/api/v1/'
const nonce=randomBytes(5).toString('hex')
const a={username:'android_'+nonce+'_a',password:randomBytes(18).toString('hex')}
const b={username:'android_'+nonce+'_b',password:randomBytes(18).toString('hex')}
// Jest's custom automator environment need not expose global fetch.
function httpRequest(method,path,body,token){
  return new Promise((resolve,reject)=>{
    const data=body===undefined||body===null?null:JSON.stringify(body)
    const req=http.request(origin+path,{method,headers:{...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{}),...(token?{Authorization:'Bearer '+token}:{})}},res=>{
      let raw=''
      res.setEncoding('utf8')
      res.on('data',chunk=>raw+=chunk)
      res.on('end',()=>resolve({status:res.statusCode,raw}))
      res.on('error',reject)
    })
    req.on('error',reject)
    req.setTimeout(12000,()=>req.destroy(Error('HTTP timeout')))
    req.end(data||undefined)
  })
}
async function api(method,path,body,token,expected=[200]){
  const r=await httpRequest(method,path,body,token)
  assert.ok(expected.includes(r.status),method+' '+path+' HTTP '+r.status)
  return r.raw?JSON.parse(r.raw):{}
}
async function wait(fn,ms=25000,label='actual App state'){
  const end=Date.now()+ms
  let lastError
  while(Date.now()<end){try{const x=await fn();if(x)return x}catch(e){lastError=e.name}await new Promise(r=>setTimeout(r,500))}
  throw Error('Timed out waiting for '+label+(lastError?' ('+lastError+')':''))
}
async function currentRoute(route){
  const page=await program.reLaunch(route)
  await page.waitFor(1500)
  const expected=route.split('?')[0].replace(/^\//,'')
  return wait(async()=>{
    const p=await program.currentPage()
    return p.path.replace(/^\//,'')===expected&&p
  },15000,'current page '+expected)
}
async function findControl(id,description){
  return wait(async()=>{
    const page=await program.currentPage()
    return await page.$('#'+id)
  },20000,description)
}
function adb(...args){
  return execFileSync('adb',args,{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']})
}
function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms))}
function keyboardVisible(){
  return /mInputShown=true|mIsInputViewShown=true/.test(adb('shell','dumpsys','input_method'))
}
async function nativeType(id,value){
  assert.match(value,/^[a-zA-Z0-9_-]+$/,'QA keyboard input must be shell-safe ASCII')
  const e=await findControl(id,'Android input '+id)
  const offset=await e.offset(), size=await e.size()
  const info=await program.callUniMethod('getSystemInfoSync')
  const dimensions=adb('shell','wm','size').trim().match(/(\d+)x(\d+)/g)
  assert.ok(dimensions&&dimensions.length,'Android screen dimensions')
  const [width,height]=dimensions.at(-1).split('x').map(Number)
  assert.ok(info.screenWidth>0&&info.screenHeight>0,'runtime screen geometry')
  const scale=width/info.screenWidth
  const x=Math.round((offset.left+size.width/2)*scale)
  const rawY=(offset.top+size.height/2)*scale
  const inset=(info.statusBarHeight||0)*scale
  // Previous run screenshot: actual account field y170..218, prior touch y218.
  // Prefer the unshifted rect center, then try alternate inset only if no IME.
  const candidates=[...new Set([rawY,rawY-inset,rawY+inset].map(Math.round))]
  let focused=false
  for(const y of candidates){
    if(x<0||x>=width||y<0||y>=height)continue
    console.log('Android touch target:',id,x,y)
    adb('shell','input','tap',String(x),String(y))
    for(let i=0;i<8;i++){await delay(250);if(keyboardVisible()){focused=true;break}}
    if(focused)break
  }
  assert.ok(focused,'Android IME did not open for '+id)
  adb('shell','input','text',value)
  await delay(500)
  // Read the actual Vue model length through a read-only QA marker.
  // No model assignment, synthetic submit, or API registration fallback.
  await wait(async()=>{
    const marker=await (await program.currentPage()).$('#'+id+'-length')
    return marker&&Number(await marker.text())===value.length
  },10000,'Android form model updated for '+id)
  if(keyboardVisible()){
    adb('shell','input','keyevent','4')
    await delay(500)
  }
  console.log('PASS: Android keyboard input verified for '+id)
}
async function authPage(u,register){
  const page=await currentRoute('/pages/account-access?screen='+(register?5:3))
  console.log('Android account page route:',page.path,'screen:',page.query?.screen)
  console.log('Android selector diagnostic:',JSON.stringify({
    inputCount:(await page.$$('input')).length,
    formRows:(await page.$$('.field')).length,
    accountId:!!(await page.$('#gc-qa-account')),
    passwordId:!!(await page.$('#gc-qa-password'))
  }))
  const username=await findControl('gc-qa-account','actual GlobalChat ID field')
  const password=await findControl('gc-qa-password','actual password field')
  console.log('PASS: real '+(register?'registration':'login')+' controls located')
  await nativeType('gc-qa-account',u.username)
  await nativeType('gc-qa-password',u.password)
  // Capture form state without ever logging the actual username/password.
  console.log('Android form input completed')
  await (await findControl('gc-qa-auth-submit','actual submit button')).tap()
  try {
    await wait(async()=> (await program.currentPage()).path.endsWith('chat-home'),25000,'chat-home after '+(register?'registration':'login'))
  } catch(e) {
    try {
      const p=await program.currentPage()
      const err=await p.$('.form-error')
      console.log('Android post-submit route:',p.path,'form error displayed:',!!err)
      // Only print the known static UI errors, never arbitrary user content.
      if(err) {
        const msg=await err.text()
        const allowed=['请填写账号和密码','密码长度须为 12–256 字节','账号或密码不正确','无法连接服务端，请检查网络与 HTTPS 地址','账号已创建，自动登录未成功。可重试登录或返回登录页。','服务端响应异常，请稍后重试']
        console.log('Android form error:',allowed.includes(msg)?msg:'other error')
      }
    } catch { console.log('Android runtime unavailable after submission') }
    try {
      const r=await httpRequest('POST','login',{username:u.username,password:u.password})
      console.log('Independent Rust login probe HTTP:',r.status)
    } catch { console.log('Independent Rust login probe unavailable') }
    try {fs.writeFileSync(process.env.GC_ANDROID_EVIDENCE+'/post-submit.png',execFileSync('adb',['exec-out','screencap','-p']))}catch{}
    throw e
  }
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
    await currentRoute('/pages/chat-single?contact='+v.username)
    await nativeType('gc-qa-composer',body)
    const button=await findControl('gc-qa-send','actual chat send button')
    await button.tap()
    const delivered=await wait(async()=> (await api('GET','conversations/'+u.username+'/messages?limit=100',null,v.token)).messages.find(m=>m.body===body),25000,'receiver server history')
    console.log('PASS: Android UI message persisted in recipient history')
    return delivered.server_msg_id
  }
  const msg='android-qa-'+nonce+'-a'
  const id=await send(a,b,msg)
  await authPage(b,false)
  await currentRoute('/pages/chat-single?contact='+a.username)
  await wait(async()=>{
    const element=await (await program.currentPage()).$('#gc-qa-message-'+id)
    return element&&(await element.text()).includes(msg)
  },25000,'actual received message rendered on Android')
  console.log('PASS: Android recipient displays persisted message')
  await send(b,a,'android-qa-'+nonce+'-b')
  console.log('PASS actual Android registration, login, bidirectional message send and server history')
})
