<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import AppGroupRtcMedia from '../components/AppGroupRtcMedia.vue'
import DesignIcon from '../components/DesignIcon.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import { createGroupCall, currentAccount, discoverGroupCalls, getGroupCall,
  groupCallAction, newClientRequestId, receiveGroupRtcSignals, sendGroupRtcSignal,
  socialErrorText, type CallMedia, type GroupCallRoom } from '../services/social-client'
import { setActiveCallRoute } from '../services/webrtc-call'
import { retainedGroupCall, clearRetainedGroupCall, ownsRetainedGroupCall, restoreRetainedGroupCall, bindRetainedRecorder } from '../services/retained-group-call'
import { createGroupCallAlert, type GroupAlertState } from '../services/group-call-alert'
import { nativePipSupported, enterNativePip, isNativePip } from '../services/android-picture-in-picture'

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
const nativePip=ref(false),pipAvailable=ref(false)
let pipTimer:ReturnType<typeof setInterval>|null=null
function refreshPip(){nativePip.value=isNativePip()}
function stopPipWatcher(){if(pipTimer)clearInterval(pipTimer);pipTimer=null;nativePip.value=false}
async function enterSystemPip(){
  if(closed||!ownsPage||phase.value!=='joined'||media.value!=='video'||!readyCount.value||nativePip.value)return
  if(!nativePipSupported()){uni.showToast({title:'当前设备不支持系统画中画',icon:'none'});return}
  const id=activeRoom
  const entered=await enterNativePip()
  if(closed||activeRoom!==id)return
  refreshPip()
  if(!entered&&!nativePip.value)uni.showToast({title:'系统画中画不可用，请检查权限或安装包',icon:'none'})
}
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
const peers=new Set<string>(),offered=new Set<string>()
const lastOffer=new Map<string,{sdp:string;requestId:string;sentAt:number;pending:boolean}>()
const lastAnswer=new Map<string,{offer:string;sdp:string;requestId:string}>()
const disconnectedAt=new Map<string,number>(),lastRestart=new Map<string,number>()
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
    const healthy=e.state==='connected'&&e.mediaReady&&e.iceState!=='failed'&&e.iceState!=='disconnected'
    if(healthy){ids.add(e.peer);disconnectedAt.delete(e.peer);if(error.value==='正在恢复成员媒体连接')error.value=''}
    else{
      ids.delete(e.peer)
      if(e.state==='disconnected'||e.state==='failed'||e.iceState==='disconnected'||e.iceState==='failed'){
        if(!disconnectedAt.has(e.peer))disconnectedAt.set(e.peer,Date.now())
        error.value='正在恢复成员媒体连接'
      }
    }
    connected.value=[...ids]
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
        peers.delete(p);offered.delete(p);lastOffer.delete(p);lastAnswer.delete(p);disconnectedAt.delete(p);lastRestart.delete(p)
        for(let i=queuedIce.length-1;i>=0;i--)if(queuedIce[i].peer===p)queuedIce.splice(i,1)
        connected.value=connected.value.filter(x=>x!==p)
        await command('remove',{peer:p})
      }
    }
    for(const p of remote){
      if(!alive())return
      if(!peers.has(p)){peers.add(p);await command('peer',{peer:p})}
      // Deterministic offerer prevents both peers creating competing initial offers.
      if(localId<p){
        const now=Date.now(),previous=lastOffer.get(p)
        const state=offered.has(p)?await command('state',{peer:p}):null
        const unhealthy=state&&(state.state==='disconnected'||state.state==='failed'||state.iceState==='disconnected'||state.iceState==='failed')
        if(unhealthy&&!disconnectedAt.has(p))disconnectedAt.set(p,now)
        const down=disconnectedAt.get(p)
        const retry=offered.has(p)&&((down!==undefined&&now-down>=4000)||(previous?.pending&&now-previous.sentAt>=12000))&&now-(lastRestart.get(p)||0)>=12000
        let offer=previous
        if(!offer||retry){
          if(retry){
            lastRestart.set(p,now)
            for(let i=queuedIce.length-1;i>=0;i--)if(queuedIce[i].peer===p)queuedIce.splice(i,1)
          }
          const result=await command('offer',{peer:p,restart:!!retry})
          if(!alive())return
          offer={sdp:result.sdp,requestId:newClientRequestId(),sentAt:0,pending:true}
          lastOffer.set(p,offer)
        }
        if(!offer.sentAt){
          await sendGroupRtcSignal(id,p,'offer',{sdp:offer.sdp},offer.requestId)
          offer.sentAt=Date.now();offered.add(p)
        }
      }
    }
    const incoming=await receiveGroupRtcSignals(id,after)
    for(const signal of incoming.signals){
      if(!alive())return
      const p=signal.sender_id
      if(remote.has(p)){
        if(signal.kind==='offer'&&p<localId&&signal.payload.sdp){
          let answer=lastAnswer.get(p)
          if(!answer||answer.offer!==signal.payload.sdp){
            await command('remote',{peer:p,description:{type:'offer',sdp:signal.payload.sdp}})
            const result=await command('answer',{peer:p})
            if(!alive())return
            answer={offer:signal.payload.sdp,sdp:result.sdp,requestId:newClientRequestId()}
            lastAnswer.set(p,answer)
          }
          await sendGroupRtcSignal(id,p,'answer',{sdp:answer.sdp},answer.requestId)
        }else if(signal.kind==='answer'&&localId<p&&signal.payload.sdp){
          const applied=await command('remote',{peer:p,description:{type:'answer',sdp:signal.payload.sdp}})
          const offer=lastOffer.get(p)
          if(applied&&offer)offer.pending=false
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
  stopPipWatcher()
  const id=activeRoom;clearRetainedGroupCall(id);activeRoom='';phase.value='ended'
  connected.value=[];peers.clear();offered.clear();lastOffer.clear();lastAnswer.clear();disconnectedAt.clear();lastRestart.clear();queuedIce.splice(0)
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
  pipAvailable.value=nativePipSupported()
  pipTimer=setInterval(refreshPip,500)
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
  stopPipWatcher()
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
  <view class="group-call" :class="{ 'multi-call': phase==='joined' && members.length>2, 'video-call': media==='video', 'native-pip':nativePip, 'screen50-layout': media==='video' && phase==='joined' && members.length<=2 && readyCount>0 }">
    <!-- #ifdef APP-PLUS -->
    <AppGroupRtcMedia ref="bridge" @reply="onReply" @event="onEvent" />
    <!-- #endif -->
    <view class="heading">
      <button v-if="phase==='joined'" id="gc-group-call-minimize" class="minimize" @click="minimize" aria-label="缩小通话"><view class="minimize-glyph"><view /></view></button>
      <text>GlobalChat 通话</text>
      <button v-if="pipAvailable && phase==='joined' && media==='video' && readyCount>0" id="gc-group-call-native-pip" class="pip-button" @click="enterSystemPip" aria-label="系统画中画">画中画</button>
      <view v-else class="heading-space" />
    </view>
    <view class="call-body">
      <view v-if="incomingMode && phase==='ready'" class="incoming-info">
        <text id="gc-group-incoming-name">{{ incomingName }}</text>
        <text id="gc-group-incoming-caller">{{ incomingCaller }} 邀请你加入群{{ media==='video'?'视频':'语音' }}通话</text>
      </view>
      <view class="media-stage" :class="{ 'voice-stage': media!=='video', 'waiting-stage': phase!=='joined' || !readyCount }">
        <view id="gc-group-remotes" class="remote-preview" :class="{hidden:media!=='video', 'single-peer': members.length<=2}" />
        <view v-if="media==='video'" id="gc-group-local" class="local-preview" />
        <view v-if="media!=='video' || phase!=='joined' || !readyCount" class="call-identity">
          <view v-if="members.length<=2 || phase!=='joined'" class="voice-ring"><ChatAvatar :label="(incomingName || incomingCaller || '群').slice(0,1)" color="#487b68" :size="115" /></view>
          <text class="caller-name">{{ incomingName || (media==='video'?'群视频通话':'群语音通话') }}</text>
        </view>
        <view v-if="media!=='video' && phase==='joined' && members.length>2" class="call-grid">
          <view v-for="p in members" :key="p.id" class="caller"><ChatAvatar :label="p.username.slice(0,1)" color="#487b68" :size="58" /><text>{{ p.username }}</text><text class="member-state">{{ p.id===room?.participant_id?'我':connected.includes(p.id)?'已连接':'等待连接' }}</text></view>
        </view>
      </view>
      <text class="status" id="gc-group-call-status">{{ phase==='joined' ? (readyCount ? '媒体已连接 · '+readyCount+' 人' : '等待群成员连接') : phase==='starting'?'正在连接…':phase==='ended'?'通话已结束':room?'群内有正在进行的通话':'发起群通话' }}</text>
      <text v-if="error" class="error">{{ error }}</text>
      <text v-if="alertKind && alertState==='silent'" class="status">当前设备铃声静音</text>
      <text v-if="alertKind && alertState==='error'" class="error">提示音播放失败，请检查设备音频设置</text>
      <view v-if="phase==='joined' && media==='video'" class="members"><text v-for="p in members" :key="p.id">{{ p.username }}{{ p.id===room?.participant_id?'（我）':'' }}</text></view>
    </view>
    <view class="controls">
      <view v-if="phase==='joined'" class="call-actions">
        <button id="gc-group-call-mute" :aria-pressed="muted" @click="toggleMute"><view class="action-circle" :class="{enabled:muted}"><DesignIcon name="mic" color="#dce8fa" /></view><text>{{ muted?'取消静音':'静音' }}</text></button>
        <button v-if="media==='video'" id="gc-group-call-camera" :aria-pressed="cameraOff" @click="toggleCamera"><view class="action-circle" :class="{enabled:cameraOff}"><DesignIcon name="video" color="#dce8fa" /></view><text>{{ cameraOff?'打开摄像头':'摄像头' }}</text></button>
      </view>
      <view class="hangup">
        <button v-if="phase==='ready'" id="gc-group-call-join" :disabled="incomingMode&&!room" @click="start"><view class="accept action-circle"><DesignIcon name="phone" color="#fff" /></view><text>{{ incomingMode?'接听':room?'加入通话':'发起通话' }}</text></button>
        <button id="gc-group-call-end" :aria-label="phase==='joined'?'退出通话':incomingMode&&phase==='ready'?'拒绝':'返回'" @click="stop(true)"><view class="end action-circle"><DesignIcon name="phone" color="#fff" /></view><text>{{ phase==='joined'?'退出通话':incomingMode&&phase==='ready'?'拒绝':'返回' }}</text></button>
      </view>
      <button v-if="incomingMode&&phase==='ready'" id="gc-group-call-later" class="later" @click="stop(true)">稍后加入</button>
    </view>
  </view>
</template>
<style scoped>
.group-call{height:100vh;height:100dvh;box-sizing:border-box;background:#132c25;color:#fff;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);display:flex;flex-direction:column;overflow:hidden;font-size:14px}
.heading{flex:0 0 52px;display:flex;align-items:center;justify-content:center;position:relative;font-size:17px;font-weight:600;padding:0 16px}
.heading-space,.minimize{width:44px;height:44px;flex:none}.heading-space{position:absolute;right:16px}.minimize{position:absolute;left:12px;display:flex;align-items:center;justify-content:center;background:transparent;padding:0;color:#fff}
.minimize-glyph{width:19px;height:15px;border:1.5px solid currentColor;border-radius:3px;position:relative}.minimize-glyph view{position:absolute;bottom:2px;right:2px;width:7px;height:5px;background:currentColor;border-radius:1px}
.call-body{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;padding:0 22px;gap:8px}
.media-stage{position:relative;width:100%;flex:1;min-height:0;border-radius:22px;background:#25473b;margin-top:12px;margin-bottom:8px;overflow:hidden}
.remote-preview{position:absolute;inset:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:minmax(0,1fr);gap:8px;overflow:hidden}
.remote-preview.single-peer{grid-template-columns:minmax(0,1fr)}.remote-preview.hidden{visibility:hidden;pointer-events:none}
.local-preview{position:absolute;right:12px;bottom:12px;width:78px;height:117px;background:#487b68;border-radius:16px;overflow:hidden;z-index:2}
.call-identity{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;pointer-events:none}
.voice-stage{background:transparent}.voice-ring{width:144px;height:144px;border-radius:50%;background:#31574a;display:flex;align-items:center;justify-content:center}
.caller-name{font-size:21px;font-weight:650;text-align:center}.incoming-info{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;font-size:16px;padding-top:8px}
.status{font-size:13px;color:#d1e4da;text-align:center;line-height:20px}.error{color:#ffb4a9;font-size:13px;text-align:center}
.members{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;font-size:11px;color:#d1e4da;max-height:40px;overflow:auto}
.controls{width:min(94%,334px);align-self:center;flex:none;display:flex;flex-direction:column;gap:12px;padding:12px 0 10px}
.call-actions,.hangup{display:flex;align-items:center;justify-content:center;gap:28px}
.controls button{background:transparent;color:#d1e4da;font-size:11px;line-height:18px;padding:0;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-width:72px}
.action-circle{width:56px;height:56px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:#31574a}
.action-circle.enabled{background:#487b68}.hangup .action-circle{width:68px;height:68px}.hangup .accept{background:#1ebc82}.hangup .end{background:#ff4b69}.hangup .end :deep(.design-icon){transform:rotate(135deg)}
.controls .later{font-size:13px;min-height:36px}.group-call button::after{border:none}
.call-grid{position:absolute;inset:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-content:start;overflow:auto}
.caller{background:#31574a;border-radius:18px;min-height:82px;padding:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-size:12px;overflow:hidden}.member-state{font-size:11px;color:#d1e4da}
.multi-call{background:#f4f4ee;color:#20352f}.multi-call .status,.multi-call .members,.multi-call .controls button{color:#586a61}.multi-call .minimize{color:#275b4d}.multi-call .action-circle{background:#275b4d}.multi-call .hangup .end{background:#ff4b69}.multi-call .caller{background:#e3eee7}.multi-call .member-state{color:#586a61}
@media(max-width:359px){.call-body{padding-inline:12px}.voice-ring{width:128px;height:128px}.controls{gap:8px}.hangup .action-circle{width:60px;height:60px}}

/* Screen 50: connected two-person video layout from the checked-in design.
 * Preserve actual camera frames, peer identity, connection status and call owner.
 * Keep the existing group grid and incoming/voice layouts unchanged. */
.screen50-layout{position:relative;background:#0d182f;color:#dce8fa}
.screen50-layout .heading{flex:0 0 9%;height:auto;color:#dce8fa;font-size:16px}
.screen50-layout .call-body{position:absolute;top:10.3%;left:0;right:0;bottom:25%;padding:0 5.65%;gap:5px}
.screen50-layout .media-stage{flex:none;height:84.08%;margin:0 0 18px;border-radius:22px;background:#142e4b;overflow:visible}
.screen50-layout .remote-preview{border-radius:22px;overflow:hidden}
.screen50-layout .local-preview{right:16px;bottom:-17px;width:78px;height:117px;border-radius:16px;background:#527897;box-shadow:none}
.screen50-layout .status,.screen50-layout .members{color:#afc1dc}
.screen50-layout .controls{position:absolute;bottom:max(4px,env(safe-area-inset-bottom));left:0;right:0;width:100%;max-width:none;height:20.6%;padding:0 0 2px;gap:8px;justify-content:space-between;box-sizing:border-box}
.screen50-layout .call-actions{width:100%;gap:0;justify-content:space-evenly}
.screen50-layout .controls button{color:#afc1dc;font-size:11px;line-height:18px;gap:8px}
.screen50-layout .action-circle{width:56px;height:56px;background:#243655}
.screen50-layout .action-circle.enabled{background:#45698d}
.screen50-layout .hangup .end{width:68px;height:68px;background:#ff4264}
.screen50-layout .hangup #gc-group-call-end>text{position:absolute;opacity:0;pointer-events:none}
.screen50-layout .hangup .end :deep(.design-icon){transform:none}
@media(max-height:680px){.screen50-layout .controls{height:23%;gap:4px}.screen50-layout .action-circle{width:48px;height:48px}.screen50-layout .hangup .end{width:58px;height:58px}.screen50-layout .media-stage{height:80%}.screen50-layout .local-preview{width:64px;height:96px}}
/* Native Activity PiP: only the existing remote video surface, no fake overlay. */
.pip-button{position:absolute;right:12px;background:transparent;color:inherit;font-size:12px;min-width:56px;height:44px;line-height:44px;padding:0 4px}
.group-call.native-pip{padding:0;background:#111;display:flex}
.group-call.native-pip .heading,.group-call.native-pip .controls,.group-call.native-pip .status,.group-call.native-pip .members,.group-call.native-pip .incoming-info,.group-call.native-pip .error,.group-call.native-pip .local-preview,.group-call.native-pip .call-identity{display:none!important}
.group-call.native-pip .call-body{padding:0;gap:0;flex:1;min-height:0}
.group-call.native-pip .media-stage{margin:0;border-radius:0;width:100%;height:100%;flex:1}
.group-call.native-pip .remote-preview{inset:0;border-radius:0;gap:0}
</style>
