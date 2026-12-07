<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import AppGroupRtcMedia from '../components/AppGroupRtcMedia.vue'
import { createGroupCall, currentAccount, discoverGroupCalls, getGroupCall,
  groupCallAction, newClientRequestId, receiveGroupRtcSignals, sendGroupRtcSignal,
  socialErrorText, type CallMedia, type GroupCallRoom } from '../services/social-client'
import { setActiveCallRoute } from '../services/webrtc-call'
import { retainedGroupCall, clearRetainedGroupCall, ownsRetainedGroupCall, restoreRetainedGroupCall, bindRetainedRecorder } from '../services/retained-group-call'
import { createGroupCallAlert, type GroupAlertState } from '../services/group-call-alert'

declare const plus: any
const bridge=ref<InstanceType<typeof AppGroupRtcMedia>|null>(null)
const room=ref<GroupCallRoom|null>(null)
const requested=ref<CallMedia>('voice')
const phase=ref<'ready'|'starting'|'joined'|'ended'>('ready')
const error=ref('')
const muted=ref(false),cameraOff=ref(false)
const connected=ref<string[]>([])
const media=computed(()=>room.value?.media||requested.value)
const members=computed(()=>room.value?.participants||[])
const readyCount=computed(()=>connected.value.filter(id=>members.value.some(p=>p.id===id)).length)
let groupId='',account='',epoch=0,closed=false,busy=false,after=0,lastBeat=0
let timer:ReturnType<typeof setInterval>|null=null
let activeRoom='',localId='',nextId=0
let invitedRoomId=''
let minimizedNavigation=false, ownsPage=false, lastStats=0
let previewTimer:ReturnType<typeof setInterval>|null=null,previewBusy=false,previewEpoch=0
function stopPreview(){
  previewEpoch++
  if(previewTimer)clearInterval(previewTimer)
  previewTimer=null
  retainedGroupCall.previewSrc='';retainedGroupCall.previewAt=0
}
async function samplePreview(){
  if(previewBusy||busy||closed||!ownsPage||phase.value!=='joined'||!retainedGroupCall.minimized||media.value!=='video'||currentAccount()!==account)return
  previewBusy=true
  const e=previewEpoch,id=activeRoom
  try{
    const result=await command('preview')
    if(closed||e!==previewEpoch||!retainedGroupCall.minimized||retainedGroupCall.roomId!==id||currentAccount()!==account)return
    if(result?.unchanged)return
    if(typeof result?.src==='string'&&result.src.startsWith('data:image/jpeg;base64,')&&result.src.length<=100000){
      retainedGroupCall.previewSrc=result.src;retainedGroupCall.previewSeq++;retainedGroupCall.previewAt=Date.now()
    }else{retainedGroupCall.previewSrc='';retainedGroupCall.previewAt=0}
  }catch{if(e===previewEpoch){retainedGroupCall.previewSrc='';retainedGroupCall.previewAt=0}}
  finally{previewBusy=false}
}
function startPreview(){
  if(previewTimer||media.value!=='video')return
  previewTimer=setInterval(()=>void samplePreview(),400)
  void samplePreview()
}
watch(()=>retainedGroupCall.minimized,v=>{if(!ownsPage)return;if(v)startPreview();else stopPreview()})
async function minimize(){
  if(closed||phase.value!=='joined'||minimizedNavigation||!ownsPage)return
  minimizedNavigation=true
  retainedGroupCall.minimized=true
  // Push the chat above the live call rather than unloading its renderjs WebRTC owner.
  uni.navigateTo({url:'/pages/chat-single?group='+encodeURIComponent(groupId),
    fail:()=>{retainedGroupCall.minimized=false;uni.showToast({title:'暂时无法缩小通话',icon:'none'})},
    complete:()=>{minimizedNavigation=false}
  })
}
watch(readyCount,n=>{if(ownsPage&&retainedGroupCall.roomId===activeRoom)retainedGroupCall.mediaConnected=n})
const incomingMode=ref(false),incomingName=ref(''),incomingCaller=ref('')
const pageVisible=ref(true),outgoingWaiting=ref(false)
const alertState=ref<GroupAlertState>('idle')
const alert=createGroupCallAlert(state=>{alertState.value=state})
const alertKind=computed(()=>{
  if(!pageVisible.value||!room.value||room.value.state!=='active')return ''
  if(phase.value==='ready'&&incomingMode.value)return 'incoming'
  if(phase.value==='joined'&&outgoingWaiting.value&&room.value.participants.length===1)return 'ringback'
  return ''
})
watch(alertKind,kind=>{if(kind)alert.start(kind);else alert.stop()},{flush:'sync'})
let tail:Promise<unknown>=Promise.resolve()
const peers=new Set<string>(),offered=new Set<string>(),answered=new Set<string>()
const queuedIce:{peer:string;candidate:string;requestId:string}[]=[]
type Reply={id:number;ok:boolean;value?:any;errorCode?:string}
const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>()
function onReply(r:Reply){
  const p=pending.get(r.id);if(!p)return
  pending.delete(r.id);clearTimeout(p.timer)
  if(r.ok)p.resolve(r.value);else p.reject(new Error('媒体设备操作失败：'+(r.errorCode||'GroupMediaError')))
}
function command(op:string,payload?:any):Promise<any>{
  const run=()=>new Promise<any>((resolve,reject)=>{
    if(closed&&op!=='close'){reject(new Error('群通话已关闭'));return}
    if(!bridge.value){reject(new Error('媒体组件不可用'));return}
    const id=++nextId
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('媒体操作超时'))},25000)
    pending.set(id,{resolve,reject,timer})
    try{bridge.value.sendCommand({id,op,payload})}catch(e){clearTimeout(timer);pending.delete(id);reject(e)}
  })
  const task=tail.then(run,run)
  tail=task.catch(()=>{})
  return task
}
function onEvent(e:any){
  if(closed||phase.value!=='joined')return
  if(e.kind==='ice'&&peers.has(e.peer)&&e.candidate){
    if(queuedIce.length<256)queuedIce.push({peer:e.peer,candidate:JSON.stringify(e.candidate),requestId:newClientRequestId()})
    else error.value='信令队列已满，请重新加入通话'
  }
  if(e.kind==='connection'&&peers.has(e.peer)){
    const ids=new Set(connected.value)
    if(e.state==='connected'&&e.mediaReady)ids.add(e.peer);else ids.delete(e.peer)
    connected.value=[...ids]
    if(e.state==='failed')error.value='成员媒体连接失败'
  }
  if(e.kind==='playback-error')error.value='音视频播放启动失败'
}
async function permissions(kind:CallMedia){
  // #ifdef APP-PLUS
  if(uni.getSystemInfoSync().platform==='android'){
    const required=['android.permission.RECORD_AUDIO',...(kind==='video'?['android.permission.CAMERA']:[])]
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('权限申请超时')),20000)
      plus.android.requestPermissions(required,(r:any)=>{
        clearTimeout(timeout)
        if(required.every(p=>r.granted?.includes(p)))resolve()
        else reject(new Error('请授权麦克风及所需摄像头权限'))
      },()=>{clearTimeout(timeout);reject(new Error('权限申请失败'))})
    })
  }
  // #endif
}
async function discover(){
  const rooms=await discoverGroupCalls(groupId)
  if(!closed&&phase.value==='ready'){
    room.value=rooms.find(r=>r.state==='active'&&(!invitedRoomId||r.id===invitedRoomId))||null
    if(invitedRoomId&&!room.value){
      phase.value='ended';error.value='该群通话已结束'
      if(incomingMode.value)uni.navigateBack({fail:()=>{}})
    }
  }
}
async function start(){
  if(closed||phase.value!=='ready'||busy)return
  if(typeof plus==='undefined'||uni.getSystemInfoSync().platform!=='android'){
    error.value='当前版本群通话仅支持 Android APP 实验对接';return
  }
  alert.stop()
  phase.value='starting';error.value='';busy=true
  const e=++epoch
  let joined:GroupCallRoom|null=null
  try{
    const existing=(await discoverGroupCalls(groupId)).find(r=>r.state==='active'&&(!invitedRoomId||r.id===invitedRoomId))
    if(invitedRoomId&&!existing){phase.value='ended';error.value='该群通话已结束';return}
    const kind=existing?.media||requested.value
    requested.value=kind;room.value=existing||null
    await nextTick()
    await permissions(kind)
    if(closed||e!==epoch)return
    await command('prepare',{media:kind})
    if(closed||e!==epoch)return
    const result:GroupCallRoom=existing
      ? await groupCallAction(existing.id,'join')
      : await createGroupCall(groupId,kind,newClientRequestId())
    joined=result
    if(closed||e!==epoch){if(result.participant_id)await groupCallAction(result.id,'leave').catch(()=>{});return}
    if(!result.participant_id||result.group_id!==groupId||result.state!=='active')throw new Error('群通话身份验证失败')
    activeRoom=result.id;localId=result.participant_id;room.value=result
    bindRetainedRecorder(activeRoom,command)
    outgoingWaiting.value=!existing&&result.participants.length===1
    after=0;lastBeat=Date.now();phase.value='joined'
    Object.assign(retainedGroupCall,{roomId:activeRoom,groupId,account,media:kind,startedAt:Date.now(),minimized:false,mediaConnected:0,audioIn:0,audioOut:0,videoIn:0,videoOut:0,previewSrc:'',previewSeq:0,previewAt:0})
    // Permission dialogs may interrupt onShow/onHide delivery. Reconcile the actual current route.
    const pages=getCurrentPages()
    const top=pages[pages.length-1]
    if(top?.route==='pages/group-call-live')pageVisible.value=true
  }catch(e){
    if(joined?.participant_id)await groupCallAction(joined.id,'leave').catch(()=>{})
    if(!closed){await command('close').catch(()=>{});phase.value='ready';error.value=socialErrorText(e)}
  }finally{busy=false}
}
async function tick(){
  if(closed||busy||!groupId)return
  if(currentAccount()!==account){void stop(false);return}
  busy=true;const e=epoch
  const alive=()=>!closed&&e===epoch
  try{
    if(phase.value==='ready'){await discover();return}
    if(phase.value!=='joined'||!activeRoom)return
    const id=activeRoom
    const heartbeat=Date.now()-lastBeat>=25000
    const latest=heartbeat?await groupCallAction(id,'heartbeat'):await getGroupCall(id)
    if(!alive())return
    if(heartbeat)lastBeat=Date.now()
    if(latest.state!=='active'||latest.participant_id!==localId){void stop(false);return}
    if(latest.participants.length>1)outgoingWaiting.value=false
    room.value=latest
    const remote=new Set(latest.participants.filter(p=>p.id!==localId).map(p=>p.id))
    for(const p of [...peers]){
      if(!remote.has(p)){
        peers.delete(p);offered.delete(p);answered.delete(p)
        connected.value=connected.value.filter(x=>x!==p)
        await command('remove',{peer:p})
      }
    }
    for(const p of remote){
      if(!alive())return
      if(!peers.has(p)){peers.add(p);await command('peer',{peer:p})}
      // Deterministic offerer prevents both peers creating competing initial offers.
      if(localId<p&&!offered.has(p)){
        const offer=await command('offer',{peer:p})
        if(!alive())return
        await sendGroupRtcSignal(id,p,'offer',{sdp:offer.sdp},newClientRequestId())
        offered.add(p)
      }
    }
    const incoming=await receiveGroupRtcSignals(id,after)
    for(const signal of incoming.signals){
      if(!alive())return
      const p=signal.sender_id
      if(remote.has(p)){
        if(signal.kind==='offer'&&p<localId&&!answered.has(p)&&signal.payload.sdp){
          await command('remote',{peer:p,description:{type:'offer',sdp:signal.payload.sdp}})
          const answer=await command('answer',{peer:p})
          if(!alive())return
          await sendGroupRtcSignal(id,p,'answer',{sdp:answer.sdp},newClientRequestId())
          answered.add(p)
        }else if(signal.kind==='answer'&&localId<p&&signal.payload.sdp){
          await command('remote',{peer:p,description:{type:'answer',sdp:signal.payload.sdp}})
        }else if(signal.kind==='ice'&&signal.payload.candidate){
          await command('ice',{peer:p,candidate:JSON.parse(signal.payload.candidate)})
        }
      }
      after=signal.id
    }
    after=Math.max(after,incoming.next_after)
    while(queuedIce.length&&alive()){
      const next=queuedIce[0]
      if(remote.has(next.peer))await sendGroupRtcSignal(id,next.peer,'ice',{candidate:next.candidate},next.requestId)
      queuedIce.shift()
    }
    if(alive()&&retainedGroupCall.minimized&&Date.now()-lastStats>=4000){
      lastStats=Date.now()
      const stats=await command('stats')
      if(alive()&&retainedGroupCall.roomId===id&&Array.isArray(stats)){
        for(const key of ['audioIn','audioOut','videoIn','videoOut'] as const)
          retainedGroupCall[key]=stats.reduce((sum,row)=>sum+(Number(row[key])||0),0)
      }
    }
  }catch(e){if(alive())error.value=socialErrorText(e)}
  finally{busy=false}
}
async function stop(navigate=true){
  if(closed)return
  alert.stop();outgoingWaiting.value=false
  closed=true;epoch++;if(timer)clearInterval(timer);timer=null
  stopPreview()
  const id=activeRoom;clearRetainedGroupCall(id);activeRoom='';phase.value='ended'
  connected.value=[];peers.clear();queuedIce.splice(0)
  try{await command('close').catch(()=>{})}
  finally{
    if(id&&currentAccount()===account)await groupCallAction(id,'leave').catch(()=>{})
    if(navigate&&pageVisible.value)uni.navigateBack()
  }
}
async function toggleMute(){
  try{await command('mute',{off:!muted.value});muted.value=!muted.value}catch(e){error.value=socialErrorText(e)}
}
async function toggleCamera(){
  try{await command('camera',{off:!cameraOff.value});cameraOff.value=!cameraOff.value}catch(e){error.value=socialErrorText(e)}
}
onLoad(options=>{
  account=currentAccount()
  if(ownsRetainedGroupCall()){phase.value='ended';error.value='已有进行中的群通话';uni.navigateBack({success:()=>restoreRetainedGroupCall()});return}
  groupId=String(options?.group||'')
  requested.value=options?.media==='video'?'video':'voice'
  invitedRoomId=String(options?.room||'')
  incomingMode.value=!!invitedRoomId&&options?.incoming==='1'
  const decodeRouteText=(value:unknown,fallback:string)=>{
    const raw=String(value||fallback)
    try{return decodeURIComponent(raw)}catch{return raw}
  }
  incomingName.value=decodeRouteText(options?.name,'群聊').slice(0,120)
  incomingCaller.value=decodeRouteText(options?.caller,'').slice(0,32)
  if(invitedRoomId&&!/^[a-f0-9]{32}$/.test(invitedRoomId)){phase.value='ended';error.value='无效群通话邀请';return}
  if(!account||!/^[a-f0-9]{32}$/.test(groupId)){phase.value='ended';error.value='请登录并选择真实群组';return}
  ownsPage=true
  setActiveCallRoute(true)
  timer=setInterval(()=>void tick(),1000)
  void tick()
})
onShow(()=>{pageVisible.value=true;if(ownsPage&&retainedGroupCall.roomId===activeRoom)retainedGroupCall.minimized=false})
onHide(()=>{pageVisible.value=false;alert.stop()})
onUnload(()=>{
  pageVisible.value=false;alert.stop()
  if(!ownsPage)return
  stopPreview()
  clearRetainedGroupCall(activeRoom)
  setActiveCallRoute(false)
  if(!closed){
    closed=true;epoch++;if(timer)clearInterval(timer);timer=null
    if(activeRoom&&currentAccount()===account)void groupCallAction(activeRoom,'leave').catch(()=>{})
  }
  for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('页面已关闭'))}
  pending.clear()
})
</script>

<template>
  <view class="group-call">
    <!-- #ifdef APP-PLUS -->
    <AppGroupRtcMedia ref="bridge" @reply="onReply" @event="onEvent" />
    <!-- #endif -->
    <view class="heading"><button v-if="phase==='joined'" id="gc-group-call-minimize" class="minimize" @click="minimize" aria-label="缩小通话">缩小</button><text>群{{ media==='video'?'视频':'语音' }}{{ incomingMode && phase==='ready'?'来电':'通话' }}</text></view>
    <view v-if="incomingMode && phase==='ready'" class="incoming-info">
      <text id="gc-group-incoming-name">{{ incomingName }}</text>
      <text id="gc-group-incoming-caller">{{ incomingCaller }} 邀请你加入群{{ media==='video'?'视频':'语音' }}通话</text>
    </view>
    <text class="status" id="gc-group-call-status">{{ phase==='joined' ? (readyCount ? '媒体已连接 · '+readyCount+' 人' : '等待群成员连接') : phase==='starting'?'正在连接…':phase==='ended'?'通话已结束':room?'群内有正在进行的通话':'发起群通话' }}</text>
    <text v-if="error" class="error">{{ error }}</text>
    <text v-if="alertKind && alertState==='silent'" class="status">当前设备铃声静音</text>
    <text v-if="alertKind && alertState==='error'" class="error">提示音播放失败，请检查设备音频设置</text>
    <view v-if="media==='video'" id="gc-group-local" class="local-preview" />
    <view id="gc-group-remotes" class="remote-preview" :class="{hidden:media!=='video'}" />
    <view class="members">
      <view v-for="p in members" :key="p.id" class="member">
        <text>{{ p.username }}</text><text>{{ p.id===room?.participant_id?'我':connected.includes(p.id)?'已连接':'等待连接' }}</text>
      </view>
    </view>
    <view class="controls">
      <button v-if="phase==='ready'" id="gc-group-call-join" :disabled="incomingMode&&!room" @click="start">{{ incomingMode?'接听':room?'加入通话':'发起通话' }}</button>
      <button v-if="incomingMode&&phase==='ready'" id="gc-group-call-later" @click="stop(true)">稍后加入</button>
      <template v-if="phase==='joined'">
        <button id="gc-group-call-mute" @click="toggleMute">{{ muted?'取消静音':'静音' }}</button>
        <button v-if="media==='video'" id="gc-group-call-camera" @click="toggleCamera">{{ cameraOff?'打开摄像头':'关闭摄像头' }}</button>
      </template>
      <button class="end" id="gc-group-call-end" @click="stop(true)">{{ phase==='joined'?'退出通话':incomingMode&&phase==='ready'?'拒绝':'返回' }}</button>
    </view>
  </view>
</template>
<style scoped>
.group-call{min-height:100vh;box-sizing:border-box;background:#111713;color:#fdfdfa;padding:24px 16px;display:flex;flex-direction:column;gap:14px}
.minimize{position:absolute;left:16px;top:24px;font-size:13px;background:#275b4d;color:white;border-radius:10px;line-height:32px;padding:0 10px}.heading{text-align:center;font-size:20px;font-weight:600;padding:12px}.status{text-align:center;font-size:15px;color:#c4dbcb}
.error{color:#ffb4a9;font-size:13px;text-align:center}.incoming-info{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:16px}
.local-preview{height:128px;max-width:160px;background:#27372e;border-radius:12px;overflow:hidden}
.remote-preview{min-height:180px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;background:#27372e;border-radius:12px;overflow:hidden}
.hidden{display:none}.members{flex:1;display:flex;flex-wrap:wrap;gap:8px}.member{padding:12px;background:#263a30;border-radius:10px;display:flex;flex-direction:column;gap:6px}
.member text:last-child{font-size:12px;color:#c4dbcb}.controls{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto;padding-bottom:env(safe-area-inset-bottom)}
.controls button{flex:1;background:#275b4d;color:#fff;font-size:14px;border-radius:12px;min-height:44px}.controls .end{background:#b7353c}
</style>
