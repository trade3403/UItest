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
    // 不要用 1x1/display:none，部分手机浏览器会当成后台媒体而节流，造成声音断续
    audioEl.style.cssText = 'position:fixed;left:-9999px;top:0;width:32px;height:32px;opacity:0;pointer-events:none;z-index:-1'
    document.body.appendChild(audioEl)
  }
  audioEl.autoplay = true
  audioEl.setAttribute('playsinline', 'true')
  audioEl.setAttribute('webkit-playsinline', 'true')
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
  <view class="call-live" :class="{ video: showVideo }">
    <!-- 远端音频：永不 display:none，否则浏览器会禁音 -->
    <audio id="gc-call-audio" class="remote-audio" autoplay />
    <view
      id="gc-call-remote"
      class="remote-host"
      :class="{ hidden: !showVideo || view.phase === 'incoming' || view.phase === 'outgoing' }"
    />
    <view v-if="showVideo" id="gc-call-local" class="local-host" :class="{ hidden: view.phase === 'incoming' }" />

    <view class="overlay" :class="{ clear: showVideo && (view.phase === 'active' || view.phase === 'connecting') }">
      <view class="peer-block" :class="{ compact: showVideo && view.phase === 'active' }">
        <ChatAvatar v-if="!(showVideo && (view.phase === 'active' || view.phase === 'connecting'))" :label="(view.peer || '?').slice(-1)" color="#d5949c" :size="112" />
        <text class="peer-name">{{ view.peer || '通话' }}</text>
        <text class="status">{{ view.statusText }}</text>
        <text v-if="view.error" class="error">{{ view.error }}</text>
      </view>

      <view class="controls">
        <view v-if="view.phase === 'connecting' || view.phase === 'active'" class="row">
          <button class="ctrl" :class="{ on: view.muted }" @click="toggleMute">
            <DesignIcon name="mic" color="#dce8fa" />
            <text>{{ view.muted ? '取消静音' : '静音' }}</text>
          </button>
          <button v-if="canToggleCamera" class="ctrl" :class="{ on: view.cameraOff }" @click="toggleCamera">
            <DesignIcon name="camera" color="#dce8fa" />
            <text>{{ view.cameraOff ? '开摄像头' : '关摄像头' }}</text>
          </button>
        </view>

        <view class="hang">
          <button v-if="isIncoming" class="accept" aria-label="接听" @click="onAccept">
            <DesignIcon name="phone" color="#fff" />
          </button>
          <button class="end" aria-label="挂断" @click="isIncoming ? onReject() : onHangup()">
            <DesignIcon name="phone" color="#fff" />
          </button>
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
  width: 126px;
  height: 178px;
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
  pointer-events: none;
  .controls, button { pointer-events: auto; }
}
.overlay.clear {
  background: linear-gradient(180deg, rgba(5,8,16,.28) 0%, rgba(5,8,16,.08) 28%, rgba(5,8,16,0) 48%, rgba(5,8,16,.55) 78%, rgba(5,8,16,.82) 100%);
}
.peer-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 48px;
}
.peer-block.compact {
  margin-top: 8px;
  gap: 4px;
  .peer-name { font-size: 18px; text-shadow: 0 1px 8px rgba(0,0,0,.55); }
  .status { font-size: 13px; text-shadow: 0 1px 6px rgba(0,0,0,.5); }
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
