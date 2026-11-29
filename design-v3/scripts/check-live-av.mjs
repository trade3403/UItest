import assert from 'node:assert/strict'

// Chromium virtual devices supply test media only. Network, recording,
// application signalling and peer connections remain real.
export async function checkLiveAv({pages,accounts,origin,call,check}){
  const [sender,receiver]=pages
  const [a,b]=accounts
  const recording=sender.locator('.recording [aria-label="完成录音并发送语音"]')
  await sender.locator('.composer [aria-label="录制语音"]').click({timeout:8000})
  await recording.waitFor({state:'visible',timeout:15000})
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
    document.addEventListener('playing',event=>{
      if(event.target instanceof HTMLAudioElement)window.__gcQaVoicePlayed=true
    },true)
  })
  await play.click({timeout:8000})
  await receiver.waitForFunction(()=>window.__gcQaVoicePlayed===true,undefined,{timeout:15000})
  check('H5 received voice message playback event')

  for(const media of ['voice','video']){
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
        await page.locator('.call-live .status').getByText(label+'中',{exact:true}).waitFor({state:'visible',timeout:40000})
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
    for(const [i,page] of pages.entries()){
      await page.goto('http://127.0.0.1:4173/#/pages/chat-single?contact='+accounts[1-i].username)
      await page.locator('.composer').waitFor({state:'visible',timeout:20000})
    }
  }
}
