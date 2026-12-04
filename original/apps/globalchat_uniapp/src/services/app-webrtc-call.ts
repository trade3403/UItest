/** APP-vue media bridge. REST signaling stays in the authenticated logic layer.
 * The render layer receives only RTC commands, never credentials or API tokens.
 */
import { callAction, createCall, currentAccount, getCall, listCallSignals,
  newClientRequestId, postCallSignal, type CallMedia, type CallRecord } from './social-client'
import type { LiveCallView } from './webrtc-call'

export type MediaCommand = { id:number; op:string; payload?:any }
type Reply = { id:number; ok:boolean; value?:any; errorCode?:string }
type MediaEvent = { kind:string; candidate?:RTCIceCandidateInit; state?:string; mediaReady?:boolean }
type Pending = { resolve:(value:any)=>void; reject:(reason:Error)=>void; timer:ReturnType<typeof setTimeout> }
const blank=():LiveCallView=>({phase:'idle',callId:'',peer:'',media:'voice',muted:false,cameraOff:false,statusText:'',error:''})
const pause=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms))
declare const plus:any
const captureErrors:Record<string,string>={
  NotAllowedError:'摄像头或麦克风未授权，请检查系统权限',
  PermissionDeniedError:'摄像头或麦克风未授权，请检查系统权限',
  NotFoundError:'未检测到所需摄像头或麦克风',
  NotReadableError:'摄像头或麦克风暂时不可用',
  OverconstrainedError:'当前设备不支持请求的媒体参数',
  SecurityError:'当前通话环境不能访问音视频设备',
  AbortError:'媒体设备启动中断',
  MediaTrackMissing:'音视频轨道未就绪',
  UnknownMediaError:'无法使用音视频设备，请检查权限后重试'
}
function captureFailure(code:string,message:string):Error{
  // Fixed category only. Never log SDP, credentials, device labels or media.
  console.warn('GC_RTC_CAPTURE '+code)
  return new Error(message)
}
async function ensureVideoPermission(media:CallMedia):Promise<void>{
  if(media!=='video'||uni.getSystemInfoSync().platform!=='android')return
  if(typeof plus==='undefined'||!plus.android||typeof plus.android.requestPermissions!=='function'){
    throw captureFailure('AndroidPermissionApiUnavailable','无法检查摄像头权限，请在系统设置中确认')
  }
  // The platform presents its normal runtime permission dialog. No automatic grant.
  await new Promise<void>((resolve,reject)=>{
    let settled=false
    const finish=(error?:Error)=>{
      if(settled)return
      settled=true;clearTimeout(timer)
      if(error)reject(error);else resolve()
    }
    const timer=setTimeout(()=>finish(captureFailure('AndroidPermissionTimeout','请先完成摄像头权限授权，再重试视频通话')),20000)
    try{
      plus.android.requestPermissions(['android.permission.CAMERA','android.permission.RECORD_AUDIO'],(r:any)=>{
        const granted=Array.isArray(r.granted)?r.granted:[]
        if(granted.includes('android.permission.CAMERA')&&granted.includes('android.permission.RECORD_AUDIO')){
          console.info('GC_RTC_CAPTURE AndroidPermissionGranted');finish();return
        }
        const permanent=Array.isArray(r.deniedAlways)&&r.deniedAlways.length>0
        finish(captureFailure(permanent?'AndroidPermissionDeniedAlways':'AndroidPermissionDenied','请在系统设置允许摄像头和麦克风后重试'))
      },()=>finish(captureFailure('AndroidPermissionRequestError','系统权限申请失败，请检查摄像头权限')))
    }catch{finish(captureFailure('AndroidPermissionRequestError','系统权限申请失败，请检查摄像头权限'))}
  })
}

export class AppWebrtcSession {
  private view=blank()
  private listeners=new Set<(v:LiveCallView)=>void>()
  private sender:((cmd:MediaCommand)=>void)|null=null
  private pending=new Map<number,Pending>()
  private nextId=0
  private timer:ReturnType<typeof setInterval>|null=null
  private epoch=0
  private busy=false
  private role:'caller'|'callee'|null=null
  private after=0
  private offered=false
  private answered=false
  private ready=false
  private peerReady=false

  snapshot(){return {...this.view}}
  subscribe(fn:(v:LiveCallView)=>void){this.listeners.add(fn);fn(this.snapshot());return ()=>{this.listeners.delete(fn)}}
  private patch(p:Partial<LiveCallView>){this.view={...this.view,...p};this.listeners.forEach(fn=>fn(this.snapshot()))}
  attachBridge(send:(cmd:MediaCommand)=>void){this.sender=send}
  detachBridge(send:(cmd:MediaCommand)=>void){
    if(this.sender!==send)return
    this.sender=null
    for(const [id,p] of this.pending){clearTimeout(p.timer);p.reject(new Error('通话页面已关闭'));this.pending.delete(id)}
    void this.hangup()
  }
  receiveReply(r:Reply){
    const p=this.pending.get(r.id);if(!p)return
    this.pending.delete(r.id);clearTimeout(p.timer)
    if(r.ok)p.resolve(r.value)
    else{const code=r.errorCode&&Object.prototype.hasOwnProperty.call(captureErrors,r.errorCode)?r.errorCode:'UnknownMediaError';p.reject(captureFailure(code,captureErrors[code]))}
  }
  receiveMediaEvent(e:MediaEvent){
    if(!this.view.callId||!['connecting','active'].includes(this.view.phase))return
    if(e.kind==='ice'&&e.candidate){
      void postCallSignal(this.view.callId,'ice',{candidate:JSON.stringify(e.candidate)},newClientRequestId()).catch(()=>this.patch({error:'信令发送失败'}))
    }
    if(e.kind==='connection'&&e.state==='connected'&&e.mediaReady){
      this.patch({phase:'active',statusText:this.view.media==='video'?'视频通话中':'语音通话中',error:''})
    }else if(e.kind==='connection'&&e.state==='failed'){
      this.patch({error:'媒体连接失败，请检查网络后重试'})
    }else if(e.kind==='connection'&&e.state==='disconnected'){
      this.patch({statusText:'网络不稳定…'})
    }else if(e.kind==='playback-error'){
      this.patch({error:'音频播放未启动，请重试通话'})
    }
  }
  private async command(op:string,payload?:any):Promise<any>{
    const end=Date.now()+8000
    while(!this.sender&&Date.now()<end)await pause(100)
    const send=this.sender
    if(!send)throw new Error('通话页面尚未就绪')
    const id=++this.nextId
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('音视频设备响应超时'))},25000)
      this.pending.set(id,{resolve,reject,timer})
      try{send({id,op,payload})}catch{clearTimeout(timer);this.pending.delete(id);reject(new Error('通话模块不可用'))}
    })
  }
  // APP capture is deferred to the visible call page after the user's dial/accept action.
  async prepareMedia(_media:CallMedia):Promise<void>{}
  bindHosts(..._args:any[]):void{}
  private stopPolling(){if(this.timer)clearInterval(this.timer);this.timer=null}
  private startPolling(){this.stopPolling();this.timer=setInterval(()=>void this.tick(),700)}
  private async reset(){
    this.epoch++;this.stopPolling();this.role=null;this.after=0;this.offered=false;this.answered=false
    this.ready=false;this.peerReady=false;this.busy=false
    if(this.sender)await this.command('close').catch(()=>{})
  }
  async startOutgoing(peer:string,media:CallMedia){
    if(!currentAccount())throw new Error('请先登录')
    await this.reset();const epoch=this.epoch
    this.role='caller';this.patch({...blank(),peer,media,phase:'outgoing',statusText:'正在准备通话…'})
    try{
      await ensureVideoPermission(media);if(epoch!==this.epoch)return
      await this.command('prepare',{media});if(epoch!==this.epoch)return
      this.ready=true
      const call=await createCall(peer,media)
      if(epoch!==this.epoch){await callAction(call.id,'cancel').catch(()=>{});return}
      this.patch({callId:call.id,statusText:'等待对方接听…'});this.startPolling()
    }catch(e){if(epoch===this.epoch){await this.reset();this.patch({phase:'ended',statusText:'通话未建立'})}throw e}
  }
  async startIncoming(call:CallRecord){
    if(!currentAccount())throw new Error('请先登录')
    await this.reset();this.role='callee'
    this.patch({...blank(),phase:'incoming',callId:call.id,peer:call.caller,media:call.media,statusText:call.media==='video'?'邀请你进行视频通话':'邀请你进行语音通话'})
    this.startPolling()
  }
  async accept(){
    if(this.view.phase!=='incoming'||!this.view.callId||this.busy)return
    const epoch=this.epoch,id=this.view.callId;this.busy=true
    try{
      await ensureVideoPermission(this.view.media);if(epoch!==this.epoch)return
      await this.command('prepare',{media:this.view.media});if(epoch!==this.epoch)return
      this.ready=true;this.patch({phase:'connecting',statusText:'正在接通…',error:''})
      await callAction(id,'accept');if(epoch!==this.epoch)return
      await this.ensurePeer()
    }catch(e){if(epoch===this.epoch){await this.command('close').catch(()=>{});this.ready=false;this.peerReady=false;this.patch({phase:'incoming',error:'无法开启音视频，请检查权限'})}throw e}
    finally{if(epoch===this.epoch)this.busy=false}
  }
  private async ensurePeer(){if(this.peerReady)return;if(!this.ready)throw new Error('媒体未就绪');await this.command('peer');this.peerReady=true}
  private async signal(kind:'offer'|'answer',sdp:string,id:string){
    await postCallSignal(id,kind,{sdp},newClientRequestId())
  }
  private async tick(){
    if(this.busy||!this.view.callId)return
    const epoch=this.epoch,id=this.view.callId;this.busy=true
    try{
      const call=await getCall(id);if(epoch!==this.epoch)return
      if(['rejected','cancelled','missed','ended'].includes(call.state)){
        await this.reset();this.patch({phase:'ended',statusText:'通话已结束'});return
      }
      if(call.state!=='accepted'||!this.ready)return
      if(this.view.phase==='outgoing')this.patch({phase:'connecting',statusText:'正在连接…'})
      await this.ensurePeer();if(epoch!==this.epoch)return
      if(this.role==='caller'&&!this.offered){
        const offer=await this.command('offer');if(epoch!==this.epoch)return
        await this.signal('offer',offer.sdp,id);this.offered=true
      }
      const page=await listCallSignals(id,this.after);if(epoch!==this.epoch)return
      for(const s of page.signals){
        if(epoch!==this.epoch)return
        if(s.kind==='offer'&&this.role==='callee'&&s.payload.sdp&&!this.answered){
          await this.command('remote',{type:'offer',sdp:s.payload.sdp})
          const answer=await this.command('answer')
          await this.signal('answer',answer.sdp,id);this.answered=true
        }else if(s.kind==='answer'&&this.role==='caller'&&s.payload.sdp){
          await this.command('remote',{type:'answer',sdp:s.payload.sdp})
        }else if(s.kind==='ice'&&s.payload.candidate){
          await this.command('ice',JSON.parse(s.payload.candidate))
        }
        this.after=s.id
      }
      this.after=Math.max(this.after,page.next_after)
    }catch{if(epoch===this.epoch)this.patch({error:'通话连接异常，请检查网络'})}
    finally{if(epoch===this.epoch)this.busy=false}
  }
  async reject(){await this.end('reject')}
  async hangup(){
    const phase=this.view.phase
    await this.end(phase==='outgoing'?'cancel':phase==='incoming'?'reject':'hangup')
  }
  private async end(action:'cancel'|'reject'|'hangup'){
    const id=this.view.callId
    await this.reset();this.patch({phase:'ended',callId:'',statusText:'通话已结束'})
    if(id)await callAction(id,action).catch(()=>{})
  }
  setMuted(muted:boolean){void this.command('mute',muted).then(()=>this.patch({muted})).catch(()=>this.patch({error:'静音设置失败'}))}
  setCameraOff(cameraOff:boolean){void this.command('camera',cameraOff).then(()=>this.patch({cameraOff})).catch(()=>this.patch({error:'摄像头设置失败'}))}
}
export const appLiveCall=new AppWebrtcSession()
