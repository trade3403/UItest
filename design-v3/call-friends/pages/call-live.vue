<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import {
  currentAccount,
  getCall,
  socialConfigured,
  socialErrorText,
  type CallMedia,
} from '../services/social-client'
import {
  liveCall,
  setActiveCallRoute,
  type LiveCallView,
} from '../services/webrtc-call'

const view = ref<LiveCallView>(liveCall.snapshot())
const leaving = ref(false)

const unsub = liveCall.subscribe(snapshot => { view.value = snapshot })

const showVideo = computed(() => view.value.media === 'video')
const isIncoming = computed(() => view.value.phase === 'incoming')
const canToggleCamera = computed(() => showVideo.value && (view.value.phase === 'connecting' || view.value.phase === 'active'))

watch(() => view.value.phase, (phase) => {
  if (phase === 'ended') leaveSoon()
})

onLoad(async (options) => {
  setActiveCallRoute(true)
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    leaveSoon()
    return
  }
  await nextTick()
  bindMediaHosts()
  const role = options?.role === 'in' ? 'in' : 'out'
  const media = (options?.media === 'video' ? 'video' : 'voice') as CallMedia
  const peer = typeof options?.peer === 'string' ? decodeURIComponent(options.peer) : ''
  const id = typeof options?.id === 'string' ? options.id : ''
  try {
    if (role === 'out') {
      if (!peer) throw new Error('缺少通话对象')
      await liveCall.startOutgoing(peer, media)
    } else {
      if (!id) throw new Error('缺少通话 ID')
      const call = await getCall(id)
      await liveCall.startIncoming(call)
      if (options?.auto === '1' && call.state === 'ringing') {
        await liveCall.accept()
      }
    }
    await nextTick()
    bindMediaHosts()
  } catch (error) {
    const message = error instanceof Error && error.message && !('status' in error)
      ? error.message
      : socialErrorText(error)
    uni.showToast({ title: message || '无法发起通话', icon: 'none' })
    leaveSoon()
  }
})

onUnmounted(() => {
  setActiveCallRoute(false)
  unsub()
  if (view.value.phase !== 'ended' && view.value.phase !== 'idle') {
    void liveCall.hangup()
  }
})

function bindMediaHosts() {
  // #ifdef H5
  const localEl = document.getElementById('gc-call-local')
  const remoteEl = document.getElementById('gc-call-remote')
  // 清掉重复 audio，避免同一远端流被播两次产生回音
  const all = Array.from(document.querySelectorAll('#gc-call-audio, audio.remote-audio')) as HTMLAudioElement[]
  let audioEl = all[0] || null
  for (let i = 1; i < all.length; i++) {
    all[i].srcObject = null
    all[i].pause()
    all[i].remove()
  }
  if (!audioEl) {
    audioEl = document.createElement('audio')
    audioEl.id = 'gc-call-audio'
    audioEl.className = 'remote-audio'
    audioEl.autoplay = true
    audioEl.setAttribute('playsinline', 'true')
    audioEl.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none'
    document.body.appendChild(audioEl)
  }
  liveCall.bindHosts(localEl, remoteEl, audioEl)
  // #endif
}

function leaveSoon() {
  if (leaving.value) return
  leaving.value = true
  setTimeout(() => {
    if (getCurrentPages().length > 1) uni.navigateBack()
    else uni.reLaunch({ url: '/pages/chat-home' })
  }, 900)
}

async function onAccept() {
  try {
    await liveCall.accept()
    await nextTick()
    bindMediaHosts()
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
  }
}

async function onReject() {
  await liveCall.reject()
  leaveSoon()
}

async function onHangup() {
  await liveCall.hangup()
  leaveSoon()
}

function toggleMute() {
  liveCall.setMuted(!view.value.muted)
}

function toggleCamera() {
  liveCall.setCameraOff(!view.value.cameraOff)
}
</script>

<template>
  <view class="call-live" :class="{ video: showVideo, 'video-in-call': showVideo && view.phase === 'active', 'incoming-call': isIncoming }">
    <!-- 远端音频：永不 display:none，否则浏览器会禁音 -->
    <audio id="gc-call-audio" class="remote-audio" autoplay />
    <view
      id="gc-call-remote"
      class="remote-host"
      :class="{ hidden: !showVideo || view.phase === 'incoming' || view.phase === 'outgoing' }"
    />
    <view v-if="showVideo" id="gc-call-local" class="local-host" :class="{ hidden: view.phase === 'incoming' }" />

    <view class="overlay">
      <text v-if="!(showVideo && view.phase === 'active')" class="call-wordmark">GlobalChat</text>
      <view class="peer-block">
        <ChatAvatar v-if="!(showVideo && view.phase === 'active')" :label="(view.peer || '?').slice(-1)" color="#d5949c" :size="144" />
        <text class="peer-name">{{ view.peer || '通话' }}</text>
        <text class="status">{{ view.statusText }}</text>
        <text v-if="view.error" class="error">{{ view.error }}</text>
      </view>

      <view class="controls">
        <view v-if="view.phase === 'connecting' || view.phase === 'active'" class="row">
          <button class="ctrl" :class="{ on: view.muted }" @click="toggleMute">
            <DesignIcon name="mic" color="currentColor" />
            <text>{{ view.muted ? '取消静音' : '静音' }}</text>
          </button>
          <button v-if="canToggleCamera" class="ctrl" :class="{ on: view.cameraOff }" @click="toggleCamera">
            <DesignIcon name="camera" color="currentColor" />
            <text>{{ view.cameraOff ? '开摄像头' : '关摄像头' }}</text>
          </button>
        </view>

        <view class="hang">
          <view class="call-action">
            <button class="end" :class="{ cancelling: view.phase === 'outgoing' }" :aria-label="isIncoming ? '拒绝' : view.phase === 'outgoing' ? '取消呼叫' : '挂断'" @click="isIncoming ? onReject() : onHangup()">
              <DesignIcon name="phone" color="#fff" />
            </button>
            <text>{{ isIncoming ? '拒绝' : view.phase === 'outgoing' ? '取消' : '挂断' }}</text>
          </view>
          <view v-if="isIncoming" class="call-action">
            <button class="accept" aria-label="接听" @click="onAccept"><DesignIcon name="phone" color="#fff" /></button>
            <text>接听</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.call-live {
  position: relative;
  min-height: 100vh;
  background: radial-gradient(circle at 20% 10%, #2a3f66, #0b1220 55%);
  color: #e8f0ff;
  overflow: hidden;
}
.call-live.video { background: #05070d; }
.remote-audio {
  position: fixed;
  left: 0;
  top: 0;
  width: 1px;
  height: 1px;
  opacity: 0.01;
  pointer-events: none;
  z-index: 0;
}
.remote-host, .local-host {
  position: absolute;
  inset: 0;
  z-index: 0;
}
.remote-host.hidden, .local-host.hidden { visibility: hidden; pointer-events: none; }
.local-host {
  inset: auto 16px 140px auto;
  width: 112px;
  height: 160px;
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 8px 24px rgba(0,0,0,.35);
  z-index: 2;
  border: 1px solid rgba(255,255,255,.18);
}
.overlay {
  position: relative;
  z-index: 3;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 72px 24px 48px;
  box-sizing: border-box;
  background: linear-gradient(180deg, rgba(5,8,16,.35), rgba(5,8,16,.55) 40%, rgba(5,8,16,.78));
}
.peer-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 48px;
}
.peer-name {
  font-size: 28px;
  font-weight: 650;
  letter-spacing: .02em;
}
.status, .error {
  font-size: 15px;
  color: #a9bddc;
}
.error { color: #ffb4b4; }
.controls { display: flex; flex-direction: column; gap: 28px; align-items: center; }
.row { display: flex; gap: 28px; }
.ctrl {
  width: 76px;
  background: transparent;
  color: #dce8fa;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  padding: 0;
  position: relative;
}
.ctrl::before {
  content: '';
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: rgba(255,255,255,.12);
  position: absolute;
  top: 0;
}
.ctrl :deep(.design-icon) {
  position: relative;
  z-index: 1;
  width: 54px;
  height: 54px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ctrl.on::before { background: #f2f5fb; }
.ctrl.on { color: #1b2a44; }
.hang { display: flex; gap: 36px; align-items: center; }
.accept, .end {
  width: 68px;
  height: 68px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.accept { background: #2fbf71; }
.end { background: #e5484d; transform: rotate(135deg); }
button::after { border: none; }
</style>

<style scoped>

.call-live,.call-live.video { background:#f4f4ee; color:#20352f; }
.call-live { font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC",system-ui,sans-serif; }
.call-live .overlay { min-height:100dvh; background:none; padding:max(44px,env(safe-area-inset-top)) 16px max(28px,env(safe-area-inset-bottom)); }
.call-live .peer-block { margin-top:clamp(24px,9vh,80px); gap:8px; text-align:center; }
.call-live .peer-name { font-size:26px; line-height:34px; letter-spacing:normal; overflow-wrap:anywhere; }
.call-live .status,.call-live .error { font-size:14px; line-height:22px; color:#586a61; }
.call-live .error { color:#9e2f36; }
.call-live .controls { flex-flow:row wrap; justify-content:center; align-items:flex-start; gap:16px; }
.call-live .row,.call-live .hang { gap:16px; }
.call-live .ctrl,.call-live .call-action { width:64px; font-size:12px; line-height:18px; color:#20352f; }
.call-live .call-action { display:grid; justify-items:center; gap:8px; }
.call-live .ctrl::before { background:#e3eee7; }
.call-live .ctrl.on::before { background:#afcdbe; }
.call-live .accept,.call-live .end { width:54px; height:54px; }
.call-live .accept { background:#275b4d; }
.call-live .end { background:#bb343e; }
.call-live .local-host { inset:max(16px,env(safe-area-inset-top)) 16px auto auto; width:clamp(74px,24vw,112px); height:auto; aspect-ratio:7/10; }
.call-live.video-in-call { background:#141c19; color:white; }
.video-in-call .overlay { background:linear-gradient(180deg,#101915a6,transparent 28%,transparent 72%,#101915c7); }
.video-in-call .peer-block { align-items:flex-start; margin-top:0; max-width:65%; text-align:left; }
.video-in-call .peer-name { font-size:17px; line-height:25px; }
.video-in-call .status,.video-in-call .call-action,.video-in-call .ctrl { color:white; }
.video-in-call .ctrl :deep(.design-icon) { color:#20352f; }
</style>

<style scoped>
.call-live,.call-live.video { background:#f7f8f3; color:#142820; max-width:480px; margin-inline:auto; }
.call-live .overlay { justify-content:flex-start; padding:max(28px,env(safe-area-inset-top)) 16px max(54px,env(safe-area-inset-bottom)); }
.call-wordmark { text-align:center; font-size:17px; line-height:26px; font-weight:700; }
.call-live .peer-block { margin-top:clamp(54px,10vh,90px); }
.call-live .peer-name { font-size:30px; line-height:42px; }
.call-live .status { color:#53655c; font-size:15px; line-height:24px; font-variant-numeric:tabular-nums; }
.call-live .controls { margin-top:auto; padding-top:44px; gap:clamp(16px,5vw,34px); }
.call-live .row,.call-live .hang { gap:clamp(16px,5vw,34px); }
.call-live .accept,.call-live .end,.call-live .ctrl::before,.call-live .ctrl :deep(.design-icon) { width:64px; height:64px; }
.call-live .ctrl { line-height:20px; }
.call-live .call-action,.call-live .ctrl { font-size:13px; line-height:20px; }
.call-live .accept { background:#297453; }
.call-live .end { background:#be382e; }
.call-live .end.cancelling { background:#f3e9e4; }
.call-live .end.cancelling :deep(svg) { stroke:#a52d25; }
.call-live.video-in-call { background:#243b32; }
.video-in-call .overlay { background:linear-gradient(180deg,#14231dcc,transparent 27%,transparent 60%,#14231de8); }
.video-in-call .peer-block { margin-top:0; }
.video-in-call .peer-name { font-size:18px; line-height:26px; }
.video-in-call .status { color:#fff; }
.video-in-call .local-host { inset:max(24px,env(safe-area-inset-top)) 20px auto auto; width:76px; height:106px; }
.video-in-call .ctrl::before { background:#f7f8f3; }
</style>
