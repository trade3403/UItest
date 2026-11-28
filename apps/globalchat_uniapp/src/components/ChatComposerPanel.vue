<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import DesignIcon from './DesignIcon.vue'
import type { IconName } from '../theme/icons'

export type ComposerPanel = 'recent' | 'favorites' | 'gif' | 'store' | 'attachments'
export type AttachmentPick = 'album' | 'camera' | 'video' | 'file'
const props = defineProps<{ panel: ComposerPanel }>()
const emit = defineEmits<{
  select: [value: string]
  change: [panel: ComposerPanel]
  attachment: [kind: AttachmentPick]
  browserFile: [kind: AttachmentPick, file: File]
  card: []
  favorites: []
  location: []
}>()
const emojis = [...'😀😃😄😁😆😅🤣😊😇🥰😍😘😗😋😜😝🤪🤔🤭🤩😏😳😢😡💯❤️👍🙏🎉🔥🌈💡📅💌👏😮😎💙✅'.replace('️','')]
const favorites = [...'🥳😸💖👏🐰🐻🐼🤩😎🌻💫🎁😘🫶🌷🍀']
const packs = [['🐱','治愈小猫'],['🐻','打工熊熊'],['🐰','兔兔日常'],['💖','心动时刻']]
const gifs = [['💪','加油'],['👍','收到'],['🥳','开心'],['🙏','谢谢'],['🌙','晚安'],['🚀','冲鸭']]
const attachments: { label: string; icon: IconName; color: string; action: string }[] = [
  { label: '相册', icon: 'grid', color: '#48a5f1', action: 'album' },
  { label: '拍照', icon: 'video', color: '#8088f7', action: 'camera' },
  { label: '拍视频', icon: 'video', color: '#2ba3c4', action: 'video' },
  { label: '位置', icon: 'discover', color: '#21bf8a', action: 'location' },
  { label: '名片', icon: 'user', color: '#6d9eed', action: 'card' },
  { label: '文件', icon: 'bookmark', color: '#f3ac32', action: 'file' },
  { label: '收藏', icon: 'bookmark', color: '#8f79ed', action: 'favorites' },
  { label: '更多', icon: 'more', color: '#7887a3', action: 'more' },
]
const tabs: { label: string; key: Exclude<ComposerPanel, 'attachments'> }[] = [
  { label: '最近', key: 'recent' }, { label: '表情', key: 'recent' }, { label: '动物', key: 'recent' },
  { label: '美食', key: 'recent' }, { label: '运动', key: 'recent' }, { label: '贴纸', key: 'store' },
  { label: 'GIF', key: 'gif' }, { label: '收藏', key: 'favorites' },
]
const activeRecent = ref(0)
const managed = ref(false)
const saved = ref<string[]>([])
const removed = ref<string[]>([])
const search = ref('')
const filteredGifs = computed(() => gifs.filter(([emoji, name]) => (emoji + name).includes(search.value.trim())))
const displayedFavorites = computed(() => favorites.filter(value => !removed.value.includes(value)))

function pickFavorite(value: string) {
  if (managed.value) removed.value.push(value)
  else emit('select', value)
}

function chooseAttachment(action: string) {
  if (action === 'album' || action === 'camera' || action === 'video' || action === 'file') {
    emit('attachment', action)
    return
  }
  if (action === 'card') return emit('card')
  if (action === 'favorites') return emit('favorites')
  if (action === 'location') return emit('location')
  uni.showToast({ title: '更多能力陆续开放', icon: 'none' })
}

function acceptFor(action: string): string {
  if (action === 'album') return 'image/jpeg,image/png,image/gif,image/webp'
  if (action === 'camera') return 'image/*'
  if (action === 'video') return 'video/mp4,video/webm,video/quicktime,video/*'
  return '*/*'
}

// #ifdef H5
function onNativePick(action: AttachmentPick, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('browserFile', action, file)
}

function installNativeBrowserPickers() {
  const root = document.querySelector('.attachment-grid')
  if (!root) return
  const tiles = Array.from(root.querySelectorAll('[data-attach]')) as HTMLElement[]
  for (const tile of tiles) {
    const action = tile.dataset.attach as AttachmentPick | undefined
    if (!action || !['album', 'camera', 'video', 'file'].includes(action)) continue
    if (tile.querySelector('input.native-pick')) continue
    tile.style.position = 'relative'
    tile.style.overflow = 'hidden'
    const input = document.createElement('input')
    input.type = 'file'
    input.className = 'native-pick'
    input.accept = acceptFor(action)
    input.setAttribute('aria-label', '选择' + (tile.innerText || action))
    if (action === 'camera') input.setAttribute('capture', 'environment')
    if (action === 'video') input.setAttribute('capture', 'environment')
    input.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;z-index:8;font-size:64px'
    input.addEventListener('click', event => event.stopPropagation())
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file) emit('browserFile', action, file)
      input.value = ''
    })
    tile.appendChild(input)
  }
}
watch(() => props.panel, panel => {
  if (panel === 'attachments') {
    void nextTick(() => {
      installNativeBrowserPickers()
      requestAnimationFrame(installNativeBrowserPickers)
    })
  }
}, { immediate: true, flush: 'post' })
// #endif

function mockAttachment(title: string) {
  uni.showModal({ title, content: '此功能仅供 UI 演示。', showCancel: false })
}
</script>

<template>
  <view class="panel" :class="'panel-' + panel">
    <template v-if="panel === 'attachments'">
      <text class="heading">添加到聊天</text>
      <text class="hint">相册 / 拍照 / 视频 / 文件可直接发送；名片与收藏已接入</text>
      <view class="attachment-grid">
        <button
          v-for="item in attachments"
          :key="item.label"
          :data-attach="item.action"
          @click="chooseAttachment(item.action)"
        >
          <view :style="{ backgroundColor: item.color }"><DesignIcon :name="item.icon" color="white" /></view>
          <text>{{ item.label }}</text>
        </button>
      </view>
      <text class="hint">单个附件最大 5 MB；视频按文件发送。发送后由服务端校验权限</text>
    </template>
    <template v-else>
      <view class="panel-tabs">
        <button
          v-for="(item, index) in tabs"
          :key="item.label"
          :class="{ active: panel === item.key && (item.key !== 'recent' || activeRecent === index) }"
          @click="activeRecent = index; emit('change', item.key)"
        >{{ item.label }}</button>
      </view>
      <template v-if="panel === 'recent'">
        <view class="emoji-grid recent">
          <button v-for="(value, i) in emojis" :key="i" @click="emit('select', value)">{{ value }}</button>
        </view>
        <view class="pages"><text>●</text> ● ● ●</view>
      </template>
      <template v-if="panel === 'favorites'">
        <view class="panel-heading"><text class="heading">我的收藏表情</text><button @click="managed = !managed">{{ managed ? '完成' : '管理' }}</button></view>
        <view class="emoji-grid favorites"><button v-for="value in displayedFavorites" :key="value" @click="pickFavorite(value)">{{ value }}</button></view>
      </template>
      <template v-if="panel === 'gif'">
        <view class="gif-search"><DesignIcon name="search" color="#8a9bb2" /><input v-model="search" placeholder="搜索动图，例如：加油、点赞" placeholder-style="color:#8a9bb2" /></view>
        <view class="gif-grid"><button v-for="[value, label] in filteredGifs" :key="label" @click="emit('select', value)"><text>{{ value }}</text><text>{{ label }} · GIF</text></button></view>
      </template>
      <template v-if="panel === 'store'">
        <view class="panel-heading"><text class="heading">热门表情包</text><button @click="mockAttachment('更多表情包')">更多</button></view>
        <view class="stickers"><button v-for="[value, label] in packs" :key="label" @click="saved.includes(label) ? emit('select', value) : saved.push(label)"><text>{{ value }}</text><view>{{ label }}<text>{{ saved.includes(label) ? '使用' : '添加' }}</text></view></button></view>
        <text class="hint">仅供表情商店演示，不涉及下载和付费</text>
      </template>
    </template>
  </view>
</template>

<style scoped lang="scss">
.panel { box-sizing:border-box; padding:0 8px 8px; background:#f5f8ff; height:299px; max-height:45vh; overflow:auto; }
.panel-attachments { padding:12px 9px 8px; }
button { background:transparent; margin:0; padding:0; color:inherit; border:0; line-height:normal; position:relative; &::after {border:0;} }
.panel-tabs { display:grid; grid-template-columns:repeat(8,minmax(0,1fr)); padding:7px 0; button { font-size:10px;color:#7286a3;min-height:32px;white-space:nowrap; } .active {font-weight:700;color:#247dfa;background:#e1edff;border-radius:9px;} }
.heading { font-size:14px;font-weight:700; }
.hint { display:block;color:#879bb5;font-size:10px;margin:4px 2px 10px; }
.panel-heading { display:flex;align-items:center;justify-content:space-between;padding:6px 7px 10px; button { color:#247dfa;font-weight:700;font-size:11px; } }
.emoji-grid {display:grid; gap:4px; button {font-size:27px;min-width:0;min-height:36px;} }
.recent {grid-template-columns:repeat(8,minmax(0,1fr));}
.favorites {grid-template-columns:repeat(4,minmax(0,1fr));button {background:white;font-size:31px;border-radius:9px;}}
.pages {text-align:center;color:#c5d4e7;letter-spacing:3px;font-size:8px;margin-top:9px;text {color:#247dfa;}}
.gif-search {height:34px;background:#fff;border-radius:9px;display:flex;align-items:center;gap:5px;padding:0 8px;margin:0 0 8px;.design-icon {width:20px;height:20px;}input {font-size:11px;flex:1;min-width:0;}}
.gif-grid,.stickers,.attachment-grid {display:grid;gap:8px;button {min-width:0;background:white;border-radius:12px;}}
.gif-grid {grid-template-columns:repeat(3,minmax(0,1fr));button {display:grid;justify-items:center;align-content:center;gap:5px;min-height:74px;font-size:10px;font-weight:700;text:first-child {font-size:34px;}}}
.stickers {grid-template-columns:1fr 1fr;margin-bottom:10px;button {display:flex;justify-content:center;align-items:center;gap:6px;min-height:71px;font-size:12px;font-weight:700;>text {font-size:36px;}view text {display:block;border-radius:16px;margin-top:7px;background:#e1f0ff;color:#247dfa;padding:4px 12px;font-size:10px;}}}
.attachment-grid {grid-template-columns:repeat(4,minmax(0,1fr));margin:12px 0;button {display:grid;justify-items:center;align-content:center;gap:7px;min-height:89px;font-size:11px;font-weight:700;overflow:hidden;view:first-child {width:43px;height:43px;border-radius:13px;display:grid;place-items:center;pointer-events:none;}}}
</style>
