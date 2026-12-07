<template><view class="group-rtc-bridge" :command="command" :change:command="media.run" /></template>
<script lang="ts">
export default {
  emits: ['reply','event'],
  data(){return {command:null as any}},
  methods:{
    sendCommand(cmd:any){this.command=cmd},
    mediaReply(reply:any){this.$emit('reply',reply)},
    mediaEvent(event:any){this.$emit('event',event)}
  }
}
</script>
<script module="media" lang="renderjs">
let local=null, owner=null, generation=0, videoWanted=false
const peers=new Map()
let recording=null
function cancelRecording(){
  const r=recording;recording=null
  if(!r)return
  clearTimeout(r.timer);r.cancelled=true
  if(r.recorder.state!=='inactive')try{r.recorder.stop()}catch{}
}

let previewCanvas=null, previewPeer='', previewTime=-1
const emit=value=>{if(owner)owner.callMethod('mediaEvent',value)}
function removeEl(el){if(el){el.pause();el.srcObject=null;el.remove()}}
function removePeer(id){
  const p=peers.get(id);if(!p)return
  peers.delete(id)
  p.pc.ontrack=null;p.pc.onicecandidate=null;p.pc.onconnectionstatechange=null
  p.pc.close();removeEl(p.audio);removeEl(p.video)
}
function close(){
  cancelRecording()
  generation++
  previewCanvas=null;previewPeer='';previewTime=-1
  for(const id of Array.from(peers.keys()))removePeer(id)
  if(local)local.getTracks().forEach(t=>t.stop())
  local=null;removeEl(document.getElementById('gc-group-local-video'))
}
function video(host,id,stream){
  let el=document.getElementById(id)
  if(!el){
    const node=document.getElementById(host);if(!node)return null
    el=document.createElement('video');el.id=id;el.autoplay=true;el.playsInline=true;el.muted=true
    el.style.cssText='width:100%;height:100%;min-height:100px;object-fit:cover'
    node.appendChild(el)
  }
  el.srcObject=stream;void el.play().catch(()=>emit({kind:'playback-error'}));return el
}
function report(id,p){
  if(peers.get(id)!==p)return
  const mediaReady=p.remote.getAudioTracks().some(t=>t.readyState==='live')&&(!videoWanted||p.remote.getVideoTracks().some(t=>t.readyState==='live'))
  emit({kind:'connection',peer:id,state:p.pc.connectionState,mediaReady})
}
function ensurePeer(id){
  if(peers.has(id))return peers.get(id)
  if(!local)throw new Error('media not prepared')
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]})
  const p={pc,remote:new MediaStream(),ice:[],audio:null,video:null}
  peers.set(id,p);local.getTracks().forEach(t=>pc.addTrack(t,local))
  pc.onicecandidate=e=>{if(e.candidate&&peers.get(id)===p)emit({kind:'ice',peer:id,candidate:e.candidate.toJSON()})}
  pc.onconnectionstatechange=()=>report(id,p)
  pc.ontrack=e=>{
    if(peers.get(id)!==p)return
    if(!p.remote.getTrackById(e.track.id))p.remote.addTrack(e.track)
    e.track.onunmute=()=>report(id,p)
    if(!p.audio){
      p.audio=document.createElement('audio');p.audio.autoplay=true;p.audio.setAttribute('playsinline','true')
      p.audio.style.cssText='position:fixed;width:1px;height:1px;opacity:.01;pointer-events:none'
      document.body.appendChild(p.audio)
    }
    p.audio.srcObject=p.remote;void p.audio.play().catch(()=>emit({kind:'playback-error'}))
    if(videoWanted)p.video=video('gc-group-remotes','gc-group-video-'+id,p.remote)
    report(id,p)
  }
  return p
}
async function execute(cmd){
  const data=cmd.payload||{}
  if(cmd.op==='close'){close();return true}
  if(cmd.op==='prepare'){
    close();const g=generation;videoWanted=data.media==='video'
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:videoWanted?{facingMode:'user'}:false})
    if(g!==generation||!stream.getAudioTracks().length||(videoWanted&&!stream.getVideoTracks().length)){
      stream.getTracks().forEach(t=>t.stop());throw new Error('media unavailable')
    }
    local=stream;if(videoWanted)video('gc-group-local','gc-group-local-video',local);return true
  }
  if(cmd.op==='mute'){local?.getAudioTracks().forEach(t=>t.enabled=!data.off);return true}
  if(cmd.op==='camera'){local?.getVideoTracks().forEach(t=>t.enabled=!data.off);return true}
  if(cmd.op==='remove'){removePeer(data.peer);return true}
  if(cmd.op==='record-start'){
    if(recording||!local||typeof MediaRecorder==='undefined')throw new Error('recording unavailable')
    const track=local.getAudioTracks().find(t=>t.readyState==='live'&&t.enabled)
    if(!track)throw new Error('microphone muted')
    const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(m=>MediaRecorder.isTypeSupported(m))
    if(!mime)throw new Error('unsupported recording format')
    const recorder=new MediaRecorder(new MediaStream([track]),{mimeType:mime,audioBitsPerSecond:32000})
    const r={recorder,chunks:[],bytes:0,cancelled:false,failed:false,started:Date.now(),timer:null}
    recorder.ondataavailable=e=>{
      if(r.cancelled||!e.data.size)return
      r.bytes+=e.data.size
      if(r.bytes>350000){r.failed=true;cancelRecording();return}
      r.chunks.push(e.data)
    }
    recorder.onerror=()=>{r.failed=true}
    recorder.start(250);recording=r
    r.timer=setTimeout(()=>{if(recording===r&&recorder.state!=='inactive')recorder.stop()},60000)
    return true
  }
  if(cmd.op==='record-cancel'){cancelRecording();return true}
  if(cmd.op==='record-finish'){
    const r=recording;if(!r||r.cancelled||r.failed)throw new Error('recording unavailable')
    clearTimeout(r.timer)
    if(r.recorder.state!=='inactive')await new Promise((resolve,reject)=>{
      r.recorder.onstop=resolve;r.recorder.onerror=reject;r.recorder.stop()
    })
    if(recording!==r||r.cancelled||r.failed)throw new Error('recording cancelled')
    recording=null
    const mime=r.recorder.mimeType.startsWith('audio/mp4')?'audio/mp4':'audio/webm'
    const blob=new Blob(r.chunks,{type:mime})
    if(!blob.size||blob.size>350000)throw new Error('invalid recording size')
    const src=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob)
    })
    return {src,mime,bytes:blob.size,duration:Date.now()-r.started}
  }
  if(cmd.op==='preview'){
    const entry=Array.from(peers.entries()).find(([id,p])=>p.video&&p.video.readyState>=2&&p.video.videoWidth>0&&p.remote.getVideoTracks().some(t=>t.readyState==='live'))
    if(!videoWanted||!entry)return null
    const [id,p]=entry,el=p.video
    if(previewPeer===id&&previewTime===el.currentTime)return {unchanged:true}
    const canvas=previewCanvas||(previewCanvas=document.createElement('canvas'))
    canvas.width=160;canvas.height=200
    const ctx=canvas.getContext('2d');if(!ctx)return null
    const scale=Math.max(160/el.videoWidth,200/el.videoHeight)
    const w=el.videoWidth*scale,h=el.videoHeight*scale
    ctx.drawImage(el,(160-w)/2,(200-h)/2,w,h)
    const src=canvas.toDataURL('image/jpeg',0.65)
    if(src.length>100000)return null
    previewPeer=id;previewTime=el.currentTime
    return {src,mediaTime:el.currentTime}
  }
  if(cmd.op==='stats'){
    const result=[]
    for(const [id,p] of peers){
      let audioIn=0,audioOut=0,videoIn=0,videoOut=0,decoded=0,encoded=0
      const reports=await p.pc.getStats()
      reports.forEach(r=>{
        const k=r.kind||r.mediaType
        if(r.type==='inbound-rtp'&&k==='audio')audioIn+=r.bytesReceived||0
        if(r.type==='outbound-rtp'&&k==='audio')audioOut+=r.bytesSent||0
        if(r.type==='inbound-rtp'&&k==='video'){videoIn+=r.bytesReceived||0;decoded+=r.framesDecoded||0}
        if(r.type==='outbound-rtp'&&k==='video'){videoOut+=r.bytesSent||0;encoded+=r.framesEncoded||0}
      })
      result.push({peer:id,audioIn,audioOut,videoIn,videoOut,decoded,encoded})
    }
    return result
  }
  if(!/^[a-f0-9]{32}$/.test(data.peer||''))throw new Error('invalid peer')
  const p=ensurePeer(data.peer)
  switch(cmd.op){
    case 'peer':return true
    case 'offer':await p.pc.setLocalDescription(await p.pc.createOffer());return {sdp:p.pc.localDescription.sdp}
    case 'answer':await p.pc.setLocalDescription(await p.pc.createAnswer());return {sdp:p.pc.localDescription.sdp}
    case 'remote':
      await p.pc.setRemoteDescription(data.description)
      for(const ice of p.ice.splice(0))await p.pc.addIceCandidate(ice)
      return true
    case 'ice':
      if(!p.pc.remoteDescription)p.ice.push(data.candidate)
      else await p.pc.addIceCandidate(data.candidate)
      return true
    default:throw new Error('unknown group media command')
  }
}
export default {
  methods:{
    async run(cmd,old,instance){
      if(!cmd||!cmd.id)return
      owner=instance
      try{instance.callMethod('mediaReply',{id:cmd.id,ok:true,value:await execute(cmd)})}
      catch(e){instance.callMethod('mediaReply',{id:cmd.id,ok:false,errorCode:['NotAllowedError','NotReadableError','NotFoundError'].includes(e?.name)?e.name:'GroupMediaError'})}
    }
  },
  beforeDestroy(){close();owner=null},
  beforeUnmount(){close();owner=null}
}
</script>
<style scoped>.group-rtc-bridge{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}</style>
