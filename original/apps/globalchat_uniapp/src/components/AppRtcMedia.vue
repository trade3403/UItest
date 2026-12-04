<template>
  <view class="gc-app-rtc-bridge" :command="command" :change:command="media.run" />
</template>
<script lang="ts">
import { appLiveCall } from '../services/app-webrtc-call'
export default {
  data(){return {command:null as any}},
  mounted(){appLiveCall.attachBridge(this.sendCommand)},
  beforeUnmount(){appLiveCall.detachBridge(this.sendCommand)},
  methods:{
    sendCommand(cmd:any){this.command=cmd},
    mediaReply(reply:any){appLiveCall.receiveReply(reply)},
    mediaEvent(event:any){appLiveCall.receiveMediaEvent(event)}
  }
}
</script>
<script module="media" lang="renderjs">
let pc=null,local=null,remote=null,audio=null,owner=null,queue=[],generation=0,videoWanted=false
const emit=(value)=>{if(owner)owner.callMethod('mediaEvent',value)}
function hostVideo(id,stream){
  const host=document.getElementById(id)
  if(!host)return
  let el=host.querySelector('video')
  if(!el){el=document.createElement('video');el.autoplay=true;el.playsInline=true;el.muted=true;el.style.cssText='width:100%;height:100%;object-fit:cover';host.appendChild(el)}
  el.srcObject=stream
  void el.play().catch(()=>{})
}
function clearMedia(){
  generation++
  if(pc){pc.ontrack=null;pc.onicecandidate=null;pc.onconnectionstatechange=null;pc.close();pc=null}
  if(local)local.getTracks().forEach(t=>t.stop())
  local=null;remote=null;queue=[]
  if(audio){audio.pause();audio.srcObject=null;audio.remove();audio=null}
  for(const id of ['gc-call-local','gc-call-remote']){
    const v=document.getElementById(id)?.querySelector('video')
    if(v){v.srcObject=null;v.remove()}
  }
}
function state(){
  if(!pc)return
  const mediaReady=!!remote&&remote.getAudioTracks().some(t=>t.readyState==='live')&&(!videoWanted||remote.getVideoTracks().some(t=>t.readyState==='live'))
  emit({kind:'connection',state:pc.connectionState,mediaReady})
}
function renderRemote(){
  if(!remote)return
  if(!audio){
    audio=document.createElement('audio');audio.autoplay=true;audio.setAttribute('playsinline','true')
    audio.style.cssText='position:fixed;width:1px;height:1px;opacity:.01;pointer-events:none'
    document.body.appendChild(audio)
  }
  audio.srcObject=remote
  void audio.play().catch(()=>emit({kind:'playback-error'}))
  if(videoWanted)hostVideo('gc-call-remote',remote)
  state()
}
async function execute(cmd){
  switch(cmd.op){
    case 'close':clearMedia();return true
    case 'prepare':{
      clearMedia();const g=generation
      videoWanted=cmd.payload.media==='video'
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:videoWanted?{facingMode:'user'}:false})
      if(g!==generation){stream.getTracks().forEach(t=>t.stop());throw new Error('closed')}
      if(!stream.getAudioTracks().length||(videoWanted&&!stream.getVideoTracks().length)){stream.getTracks().forEach(t=>t.stop());throw new Error('missing track')}
      local=stream
      if(videoWanted)hostVideo('gc-call-local',local)
      return true
    }
    case 'peer':
      if(pc)return true
      if(!local)throw new Error('media not prepared')
      pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]})
      local.getTracks().forEach(t=>pc.addTrack(t,local))
      pc.onicecandidate=e=>{if(e.candidate)emit({kind:'ice',candidate:e.candidate.toJSON()})}
      pc.onconnectionstatechange=state
      pc.ontrack=e=>{
        if(!remote)remote=new MediaStream()
        if(!remote.getTrackById(e.track.id))remote.addTrack(e.track)
        e.track.onunmute=state
        renderRemote()
      }
      return true
    case 'offer':{
      const d=await pc.createOffer();await pc.setLocalDescription(d);return {sdp:pc.localDescription.sdp}
    }
    case 'answer':{
      const d=await pc.createAnswer();await pc.setLocalDescription(d);return {sdp:pc.localDescription.sdp}
    }
    case 'remote':
      await pc.setRemoteDescription(cmd.payload)
      for(const c of queue.splice(0)){try{await pc.addIceCandidate(c)}catch{}}
      return true
    case 'ice':
      if(!pc.remoteDescription)queue.push(cmd.payload)
      else try{await pc.addIceCandidate(cmd.payload)}catch{}
      return true
    case 'mute':local?.getAudioTracks().forEach(t=>t.enabled=!cmd.payload);return true
    case 'camera':local?.getVideoTracks().forEach(t=>t.enabled=!cmd.payload);return true
    default:throw new Error('unknown media command')
  }
}
export default {
  methods:{
    async run(cmd,old,instance){
      if(!cmd||!cmd.id)return
      owner=instance
      try{instance.callMethod('mediaReply',{id:cmd.id,ok:true,value:await execute(cmd)})}
      catch(error){
        const allowed=['NotAllowedError','PermissionDeniedError','NotFoundError','NotReadableError','OverconstrainedError','SecurityError','AbortError']
        const errorCode=allowed.includes(error?.name)?error.name:(error?.message==='missing track'?'MediaTrackMissing':'UnknownMediaError')
        instance.callMethod('mediaReply',{id:cmd.id,ok:false,errorCode})
      }
    }
  },
  beforeDestroy(){clearMedia();owner=null},
  beforeUnmount(){clearMedia();owner=null}
}
</script>
<style scoped>
.gc-app-rtc-bridge{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
</style>
