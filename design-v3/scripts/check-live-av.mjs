import assert from 'node:assert/strict'

// Chromium virtual devices supply test media only. Network, recording,
// application signalling and peer connections remain real.
export async function checkLiveAv({pages,accounts,origin,call,check}){
  const [sender,receiver]=pages
  const [a,b]=accounts
  const failures=[]
  try {
  // Earlier business scenarios may leave the pages on group approvals or settings.
  // Reset both endpoints to their private chat before testing actual recording.
  for(const [i,page] of pages.entries()){
    await page.goto('http://127.0.0.1:4173/#/pages/chat-single?contact='+accounts[1-i].username)
    await page.reload()
    await page.locator('.composer').waitFor({state:'visible',timeout:20000})
  }
  const recording=sender.locator('.recording-panel .record-submit')
  // Diagnose the runner device independently before exercising the application.
  const probe=await sender.evaluate(async()=>{
    const result={secure:window.isSecureContext,mediaDevices:!!navigator.mediaDevices,recorder:typeof MediaRecorder!=='undefined',formats:[],audio:false,error:''}
    let stream
    try{
      if(result.recorder)result.formats=['audio/webm','audio/mp4'].filter(x=>MediaRecorder.isTypeSupported(x))
      stream=await navigator.mediaDevices.getUserMedia({audio:true})
      result.audio=stream.getAudioTracks().some(t=>t.readyState==='live')
    }catch(e){result.error=e.name||'unknown'}
    finally{stream?.getTracks().forEach(t=>t.stop())}
    return result
  })
  console.log('Runner microphone probe',JSON.stringify(probe))
  assert.ok(probe.audio&&probe.recorder&&probe.formats.length,'Runner capture unavailable')
  await sender.locator('.composer [aria-label="录制语音"]').click({timeout:8000})
  try {
    await recording.waitFor({state:'visible',timeout:15000})
  } catch(error) {
    console.log('Recording UI diagnostic',JSON.stringify(await sender.evaluate(()=>({
      recording:!!document.querySelector('.recording'),
      microphoneButton:!!document.querySelector('.composer [aria-label="录制语音"]'),
      toastCount:document.querySelectorAll('uni-toast').length,
      controls:Array.from(document.querySelectorAll('.recording button,.recording uni-button')).map(el=>({className:el.className,label:el.getAttribute('aria-label'),width:Math.round(el.getBoundingClientRect().width),height:Math.round(el.getBoundingClientRect().height)}))
    }))))
    throw error
  }
  await sender.waitForTimeout(1800)
  const [upload,sent]=await Promise.all([
    sender.waitForResponse(r=>r.url().startsWith(origin+'/api/v1/attachments?')&&r.request().method()==='POST',{timeout:40000}),
    sender.waitForResponse(r=>r.url()===origin+'/api/v1/messages'&&r.request().method()==='POST',{timeout:45000}),
    recording.click({timeout:8000})
  ])
  assert.equal(upload.status(),201)
  assert.ok([200,201].includes(sent.status()))
  const voice=await upload.json()
  assert.equal(voice.kind,'voice');assert.ok(voice.size_bytes>100)
  const history=await call(b,'GET','conversations/'+a.username+'/messages?limit=100')
  assert.ok(history.messages.some(x=>x.attachment?.id===voice.id))
  check('H5 actual MediaRecorder capture and real voice message delivery (virtual mic)')
  const play=receiver.locator('.real-media-voice[aria-label="播放语音 '+voice.filename+'"]')
  await play.waitFor({state:'visible',timeout:20000})
  await receiver.evaluate(()=>{
    window.__gcQaVoicePlayed=false
    // uni.createInnerAudioContext may use a detached HTMLAudioElement.
    // Observe real playback on that element without altering the play result.
    const original=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(...args){
      if(this instanceof HTMLAudioElement) this.addEventListener('playing',()=>{
        window.__gcQaVoicePlayed=true
      },{once:true})
      return original.apply(this,args)
    }
  })
  await play.click({timeout:8000})
  await receiver.waitForFunction(()=>window.__gcQaVoicePlayed===true,undefined,{timeout:15000})
  check('H5 received voice message playback event')

  } catch(error) {
    failures.push('voice recording/playback: '+error.name)
    console.error('Voice recording/playback failed:',error.message)
  }
  for(const media of ['voice','video']){
    try {
    for(const [i,page] of pages.entries()){
      await page.goto('http://127.0.0.1:4173/#/pages/chat-single?contact='+accounts[1-i].username)
      await page.reload()
      await page.locator('.composer').waitFor({state:'visible',timeout:20000})
    }
    const label=media==='video'?'视频通话':'语音通话'
    const [created]=await Promise.all([
      sender.waitForResponse(r=>r.url()===origin+'/api/v1/calls'&&r.request().method()==='POST',{timeout:25000}),
      sender.locator('[aria-label="'+label+'"]').click({timeout:8000})
    ])
    assert.ok([200,201].includes(created.status()))
    const record=await created.json()
    assert.ok(record.id)
    try {
      await receiver.getByText('接听',{exact:true}).last().click({timeout:20000})
      for(const page of pages){
        await page.locator('.call-live').waitFor({state:'visible',timeout:20000})
        await page.locator('.call-live .status').filter({hasText:label+'中'}).waitFor({state:'visible',timeout:40000})
        // Confirm actual remote media element advances, not merely server state.
        await page.waitForFunction(()=>{
          const audio=document.querySelector('#gc-call-audio')
          return audio instanceof HTMLAudioElement&&audio.srcObject instanceof MediaStream&&
            audio.srcObject.getAudioTracks().some(t=>t.readyState==='live')&&!audio.paused&&audio.currentTime>0.5
        },undefined,{timeout:30000})
        if(media==='video'){
          await page.waitForFunction(()=>{
            const video=document.querySelector('#gc-call-remote video')
            return video instanceof HTMLVideoElement&&video.videoWidth>0&&video.videoHeight>0&&
              !video.paused&&video.currentTime>0.5
          },undefined,{timeout:30000})
        }
      }
      check('H5 '+media+' WebRTC call: both endpoints received playing remote media')
      await sender.locator('.call-live [aria-label="挂断"]').click({timeout:8000})
      for(const page of pages) await page.locator('.call-live').waitFor({state:'hidden',timeout:20000})
      const ended=await call(a,'GET','calls/'+record.id)
      assert.equal(ended.state,'ended')
      check('H5 '+media+' hangup and server ended state')
    }finally{
      // Only end the call created by this QA run if it remains active.
      const state=await call(a,'GET','calls/'+record.id).catch(()=>null)
      if(state&&['ringing','accepted'].includes(state.state)){
        await call(a,'POST','calls/'+record.id+'/actions',{action:state.state==='ringing'?'cancel':'hangup'},[200,204]).catch(()=>{})
      }
    }
    } catch(error) {
      failures.push(media+' call: '+error.name)
      console.error(media+' call failed:',error.message)
    }
  }
  assert.deepEqual(failures,[],'One or more independent AV cases failed')
}
