import { reactive } from 'vue'
import { currentAccount } from './social-client'

export const retainedGroupCall = reactive({
  roomId:'', groupId:'', account:'', media:'voice' as 'voice'|'video',
  startedAt:0, minimized:false, mediaConnected:0, audioIn:0, audioOut:0, videoIn:0, videoOut:0, previewSrc:'', previewSeq:0, previewAt:0,
})
export function clearRetainedGroupCall(roomId:string){
  if(retainedGroupCall.roomId!==roomId)return
  unbindRetainedRecorder(roomId)
  Object.assign(retainedGroupCall,{roomId:'',groupId:'',account:'',startedAt:0,minimized:false,mediaConnected:0,audioIn:0,audioOut:0,videoIn:0,videoOut:0,previewSrc:'',previewSeq:0,previewAt:0})
}
export function ownsRetainedGroupCall(){
  return !!retainedGroupCall.roomId && retainedGroupCall.account===currentAccount()
}
export function restoreRetainedGroupCall(){
  if(!ownsRetainedGroupCall())return false
  const pages=getCurrentPages()
  let index=-1
  for(let i=pages.length-1;i>=0;i--){
    if(pages[i].route==='pages/group-call-live'){index=i;break}
  }
  if(index<0)return false
  const delta=pages.length-1-index
  if(delta)uni.navigateBack({delta,fail:()=>uni.showToast({title:'无法恢复通话，请返回上一级',icon:'none'})})
  return true
}

let recorderOwner:{roomId:string; command:(op:string)=>Promise<any>}|null=null
export function bindRetainedRecorder(roomId:string,command:(op:string)=>Promise<any>){
  recorderOwner={roomId,command}
}
export function unbindRetainedRecorder(roomId:string){
  if(recorderOwner?.roomId===roomId)recorderOwner=null
}
export async function retainedRecordCommand(op:'record-start'|'record-finish'|'record-cancel'){
  const owner=recorderOwner
  if(!owner||!ownsRetainedGroupCall()||owner.roomId!==retainedGroupCall.roomId||(op!=='record-cancel'&&!retainedGroupCall.minimized))throw new Error('通话录音不可用')
  const result=await owner.command(op)
  if(recorderOwner!==owner||!ownsRetainedGroupCall())throw new Error('通话已结束')
  return result
}
