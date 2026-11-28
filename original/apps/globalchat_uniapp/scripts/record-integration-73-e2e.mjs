#!/usr/bin/env node
/**
 * Original 73-state uni-app regression census, NOT 73 independently registered routes.
 * Walks all 73 documented design states of the real H5 build, never substitutes mocks.
 * UI rendering != visual pixel parity, native-device verification or live Rust HTTP test.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'

const base = 'http://127.0.0.1:41757'
const output = path.resolve('test-results/recordings/integration-73')
await mkdir(output, {recursive:true})
const fixed = [
  [1,'account-access?screen=1&preview=1','GlobalChat'],
  [2,'account-access?screen=2','GlobalChat'],
  [3,'account-access?screen=3','账号密码登录'],
  [4,'account-access?screen=4','短信验证码登录'],
  [5,'account-access?screen=5','创建账号'],
  [6,'account-access?screen=6','找回密码'],
  [7,'account-access?screen=7','服务条款与隐私'],
  [8,'chat-home','GlobalChat'],
  [9,'chat-directory?mode=search','全局搜索'],
  [10,'chat-directory?mode=pinned','置顶消息'],
  [11,'chat-single','张婷'],
  [12,'chat-single?panel=recent','最近'],
  [13,'chat-single?panel=favorites','我的收藏表情'],
  [14,'chat-single?panel=gif','加油'],
  [15,'chat-single?panel=store','热门表情包'],
  [16,'chat-single?panel=attachments','添加到聊天'],
  [17,'chat-single?state=voice','张婷'],
  [18,'chat-single?state=actions','表情回应'],
  [19,'chat-tools?mode=picker','附件选择'],
  [20,'chat-tools?mode=image','项目讨论截图'],
  [21,'chat-tools?mode=file','文件预览'],
  [22,'chat-tools?mode=forward','消息转发'],
  [23,'chat-tools?mode=settings','单聊设置'],
  [24,'chat-tools?mode=media','聊天文件与媒体'],
  [25,'chat-single?group=product','产品研发群'],
  [26,'chat-groups?mode=list','我的群组'],
  [27,'chat-groups?mode=settings','群资料'],
  [28,'chat-groups?mode=members','群成员'],
  [29,'chat-groups?mode=create','创建群聊'],
  [30,'chat-groups?mode=notice','群公告'],
  [31,'chat-groups?mode=invite','邀请加入群聊'],
  [32,'chat-groups?mode=manage','群治理设置'],
  [33,'chat-contacts?mode=list','通讯录主页'],
  [34,'chat-contacts?mode=requests','新的朋友'],
  [35,'chat-contacts?mode=add','添加好友'],
  [36,'chat-contacts?mode=profile','好友名片'],
  [37,'chat-contacts?mode=application','好友申请'],
  [38,'chat-contacts?mode=settings','好友资料设置'],
  [39,'chat-contacts?mode=blocked','黑名单'],
  [40,'moments','朋友圈'], // intentional Discover -> Moments product change
]
const sections = [
 '扫一扫','我的二维码','收藏','文件中心','通话记录','语音呼叫中','语音来电',
 '语音通话中','视频呼叫中','视频通话中','多人通话','通话详情','我的主页',
 '编辑个人资料','我的个人名片','账号安全','登录设备','设置主页','通知设置',
 '隐私设置','外观与主题','语言选择','存储空间','关于 GlobalChat','通知中心',
 '系统公告详情','待处理申请','举报与客服','离线与网络异常','重新连接中',
 '空聊天列表','相机权限申请','麦克风权限申请'
]
// Full-screen calling states deliberately display "GlobalChat 通话" rather than
// the design-state labels, so assert the actual call body rather than inventing a header.
const liveCallText = {
  46:'正在等待接听', 47:'邀请你进行语音通话', 48:'通话中 12:36',
  49:'正在连接视频', 50:'高清视频', 51:'产品研发群 · 6 人正在通话',
}
for (let i=0;i<sections.length;i++){
  const id=41+i
  fixed.push([id,'app-sections?screen='+id,liveCallText[id]||sections[i]])
}
assert.equal(fixed.length,73,'73 source screen mappings are required')
assert.equal(new Set(fixed.map(x=>x[0])).size,73)
assert.deepEqual(fixed.map(x=>x[0]),Array.from({length:73},(_,i)=>i+1))
let server,browser,context,page,video,problem=''
const results=[]
const jsErrors=[]
async function ready(){
  for(let i=0;i<80;i++){
    if(server?.exitCode!==null && server?.exitCode!==undefined) throw Error('static H5 server stopped')
    try{ const r=await fetch(base,{signal:AbortSignal.timeout(1000)});if(r.ok)return }catch{}
    await new Promise(resolve=>setTimeout(resolve,250))
  }
  throw Error('unable to serve actual H5 build')
}
async function render(entry,viewport){
  const [id,pathName,expected]=entry
  const route='/#/pages/'+pathName
  await page.setViewportSize({width:viewport,height:844})
  await page.goto(base+route,{waitUntil:'domcontentloaded',timeout:12000})
  // Hash router sometimes retains the previous component when mode changes.
  await page.reload({waitUntil:'domcontentloaded',timeout:12000})
  await page.waitForFunction(expected=>document.body?.innerText?.includes(expected),
    expected,{timeout:12000})
  await page.locator('uni-page-body, .chat-home, .auth, .thread, .screen, .directory, .tools, .moments-page')
    .first().waitFor({state:'visible',timeout:10000})
  const measure=await page.evaluate(()=>({
    width:document.documentElement.clientWidth,
    scroll:document.documentElement.scrollWidth,
    textLength:document.body.innerText.trim().length,
  }))
  assert.ok(measure.textLength>15,'screen '+id+' mounted but blank: '+JSON.stringify(measure))
  assert.ok(measure.scroll<=measure.width+3,
    'screen '+id+' has horizontal overflow '+JSON.stringify(measure))
  if(viewport===390){
    await page.screenshot({path:path.join(output,'screen_'+String(id).padStart(2,'0')+'.png'),
      animations:'disabled',fullPage:true})
    await page.waitForTimeout(130)
  }
  results.push({id,route,expected,viewport,rendered:true,hasOverflow:false})
}
try{
  server=spawn('python3',['-m','http.server','41757','--bind','127.0.0.1',
    '--directory','dist/build/h5'],{stdio:'ignore'})
  await ready()
  browser=await chromium.launch({headless:true,args:['--no-sandbox']})
  context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,
    locale:'zh-CN',recordVideo:{dir:output,size:{width:390,height:844}}})
  page=await context.newPage()
  page.on('pageerror',e=>jsErrors.push({route:page.url(),error:e.message}))
  for(const entry of fixed){
    try{
      await render(entry,390)
      console.log('PASS original screen state '+entry[0]+': '+entry[2])
    }catch(e){
      problem='screen '+entry[0]+' '+entry[1]+' '+(e?.stack||String(e))
      await page.screenshot({path:path.join(output,'failure_screen_'+entry[0]+'.png'),fullPage:true}).catch(()=>{})
      throw e
    }
  }
  // Additional regression for realistic narrow and wide devices.
  for(const w of [320,414]){
    for(const id of [1,8,11,19,25,26,33,40,45,53,54,58,73]){
      await render(fixed[id-1],w)
    }
  }
  if(jsErrors.length)throw Error('Real browser page exceptions: '+JSON.stringify(jsErrors.slice(0,12)))
  console.log('PASS: 73 distinct design states rendered without blank screens/overflow; 26 extra width checks')
}catch(e){
  if(!problem)problem=e?.stack||String(e)
  console.error(problem)
}finally{
  try{
    video=page?.video()
    await context?.close()
    if(video)await video.saveAs(path.join(output,'globalchat-73-integration-census.webm'))
  }catch(e){problem+='\nvideo finalization failed: '+String(e)}
  await browser?.close().catch(()=>{})
  server?.kill('SIGTERM')
  let bytes=0
  try{bytes=(await stat(path.join(output,'globalchat-73-integration-census.webm'))).size}catch{}
  if(bytes<1024)problem+='\nreal 73-screen recording missing or too small'
  await writeFile(path.join(output,'integration-summary.json'),JSON.stringify({
    status:problem?'FAIL':'PASS',uniqueStates:73,
    checked:results.length,desktopWidths:[320,390,414],videoBytes:bytes,jsErrors,problem,
    note:'Authentic compiled 73-state UI, not a pixel-perfect comparator; media/account backend validated separately.',
    results,
  },null,2))
}
if(problem)process.exitCode=1
