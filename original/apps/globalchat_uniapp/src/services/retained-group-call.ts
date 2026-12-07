import { reactive } from 'vue'
import { currentAccount } from './social-client'

export const retainedGroupCall = reactive({
  roomId:'', groupId:'', account:'', media:'voice' as 'voice'|'video',
  startedAt:0, minimized:false, mediaConnected:0, audioIn:0, audioOut:0, videoIn:0, videoOut:0, previewSrc:'', previewSeq:0, previewAt:0,
})
export function clearRetainedGroupCall(roomId:string){
  if(retainedGroupCall.roomId!==roomId)return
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
