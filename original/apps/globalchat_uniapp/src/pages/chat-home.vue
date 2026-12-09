<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref, watchEffect, type Directive } from 'vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import { icons } from '../theme/icons'
import zh from '../locales/zh-CN.json'
import en from '../locales/en-US.json'
import { palette, sharedStyles, type Theme } from '../theme/tokens'
import { socialConfigured, currentAccount, loadConversations, loadGroups, loadConversationPins, socialErrorText } from '../services/social-client'
import { startIncomingCallWatcher } from '../services/incoming-calls'

// uni-input renders its editable input inside a wrapper on H5.
const setSearchLabel = (element: HTMLElement, { value }: { value: string }) => {
  element.querySelector('input')?.setAttribute('aria-label', value)
}
const vSearchLabel: Directive<HTMLElement, string> = { mounted: setSearchLabel, updated: setSearchLabel }

const shortcuts = [
  { label: 'newChat', icon: 'smile' },
  { label: 'groups', icon: 'group' },
  { label: 'contacts', icon: 'user' },
  { label: 'scan', icon: 'qr' },
] as const

const tabs = [
  { label: 'chats', icon: 'smile' },
  { label: 'addressBook', icon: 'user' },
  { label: 'discover', icon: 'grid' },
  { label: 'calls', icon: 'phone' },
  { label: 'me', icon: 'user' },
] as const

const fixtures = [
  { id: 'product', initial: '产', icon: 'users', color: '#68A9ED', unread: 12, pinned: true, muted: true },
  { id: 'notice', initial: 'G', icon: 'notice', color: '#FDBA45', unread: 3, pinned: true, verified: true },
  { id: 'ting', initial: '张', icon: 'user', color: '#E79B9D', unread: 0, read: true },
  { id: 'project', initial: '项', icon: 'users', color: '#56AE9E', unread: 0 },
  { id: 'hao', initial: '王', icon: 'user', color: '#7199CC', unread: 0, read: true },
  { id: 'global', initial: '海', icon: 'users', color: '#3F8CF6', unread: 0 },
] as const

interface RealRoom {
  id: string; target: string; group: boolean;
  initial: string; title: string; preview: string; time: string;
  unread: number; color: string; updatedAt: number; pinnedAt: number
}
const loggedIn = ref(!!currentAccount())
const realRooms = ref<RealRoom[]>([])
let homeEpoch=0
let roomsOwner=''
const realQuery = computed(() => realRooms.value.filter(item =>
  (!pinnedOnly.value || item.pinnedAt>0) && (item.title + item.preview).toLowerCase().includes(query.value.trim().toLowerCase())))
const totalUnread = computed(() => socialConfigured
  ? realRooms.value.reduce((sum, row) => sum + row.unread, 0)
  : fixtures.reduce((sum, row) => sum + row.unread, 0))
async function refreshHome() {
  const epoch=++homeEpoch, owner=currentAccount()
  loggedIn.value = !!owner
  if(roomsOwner!==owner){realRooms.value=[];roomsOwner=owner}
  if (!socialConfigured || !loggedIn.value) { realRooms.value = []; return }
  try {
    const account=currentAccount()
    const [direct, groups, pins] = await Promise.all([loadConversations(), loadGroups(), loadConversationPins()])
    if(!account || currentAccount()!==account || epoch!==homeEpoch)return
    const pinTime=(kind:'dm'|'group',target:string)=>pins.find(p=>p.kind===kind&&p.target===target)?.pinned_at_ms||0
    const rooms:RealRoom[] = [
      ...direct.map(row => ({
        id: 'u:' + row.peer, target: row.peer, group: false,
        initial: row.peer[0], title: row.peer, preview: row.last_message.recalled_at_ms ? '消息已撤回' : row.last_message.body,
        time: new Date(row.last_message.created_at_ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        unread: row.unread_count, color: '#e79b9d', updatedAt: row.last_message.created_at_ms, pinnedAt:pinTime('dm',row.peer),
      })),
      ...groups.map(row => ({
        id: 'g:' + row.id, target: row.id, group: true,
        initial: row.name[0], title: row.name,
        preview: '群主：' + row.owner,
        time: '', unread: row.unread_count, color: '#589cdd', updatedAt: 0, pinnedAt:pinTime('group',row.id),
      })),
    ]
    for(const pin of pins){
      if(pin.kind==='dm'&&pin.pinned_at_ms&&!rooms.some(r=>!r.group&&r.target===pin.target)){
        rooms.push({id:'u:'+pin.target,target:pin.target,group:false,initial:pin.target[0],title:pin.target,preview:'置顶会话',time:'',unread:0,color:'#487b68',updatedAt:0,pinnedAt:pin.pinned_at_ms})
      }
    }
    realRooms.value=rooms.sort((a,b)=>b.pinnedAt-a.pinnedAt||b.updatedAt-a.updatedAt||a.id.localeCompare(b.id))
  } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
}
function openRealRoom(room: RealRoom) {
  uni.navigateTo({
    url: '/pages/chat-single?' + (room.group ? 'group=' : 'contact=') + encodeURIComponent(room.target),
  })
}
onShow(() => {
  void refreshHome()
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
})
const storedTheme = uni.getStorageSync('globalchat.theme')
const storedLocale = uni.getStorageSync('globalchat.locale')
const theme = ref<Theme>(storedTheme === 'dark' ? 'dark' : 'light')
const locale = ref(storedLocale === 'en-US' ? 'en-US' : 'zh-CN')
const copy = computed(() => locale.value === 'zh-CN' ? zh : en)
const colors = computed(() => theme.value === 'light'
  ? { ...palette.light, toolbar: '#fff', tile: '#f0f4ff', danger: '#ff4964' }
  : palette.dark)
const screenStyles = computed(() => ({
  ...sharedStyles,
  ...Object.fromEntries(Object.entries(colors.value).map(([key, value]) => [`--${key}`, value])),
}))

const tab = ref<(typeof tabs)[number]['label']>('chats')
onLoad(options => {
  const target = tabs[Number(options?.tab)]
  if (target?.label === 'addressBook') uni.redirectTo({ url: '/pages/chat-contacts?mode=list' })
  else if (target?.label === 'discover') uni.redirectTo({ url: '/pages/moments' })
  else if (target && target.label !== 'chats') uni.redirectTo({ url: screenUrl({ calls: 45, me: 53 }[target.label]) })
})
const searchOpen = ref(false)
const query = ref('')
const pinnedOnly = ref(false)
const menuOpen = ref(false)
const conversations = computed(() => {
  const term = query.value.trim().toLowerCase()
  return fixtures.map((fixture, index) => ({ ...fixture, ...copy.value.conversations[index] }))
    .filter((chat) => (!pinnedOnly.value || 'pinned' in chat)
      && `${chat.title} ${chat.preview}`.toLowerCase().includes(term))
})

watchEffect(() => {
  // #ifdef H5
  document.documentElement.lang = locale.value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.value.toolbar)
  // #endif
  // #ifdef APP-PLUS
  uni.setNavigationBarColor({
    frontColor: theme.value === 'dark' ? '#ffffff' : '#000000',
    backgroundColor: colors.value.toolbar,
  })
  // #endif
})

function openAuthLogin() { uni.navigateTo({ url: '/pages/account-access?screen=3' }) }
function closeSearch() {
  searchOpen.value = false
  query.value = ''
}

function selectTab(label: typeof tab.value) {
  if (label === 'addressBook') {
    uni.navigateTo({ url: '/pages/chat-contacts?mode=list' })
    return
  }
  if (label === 'discover') {
    uni.navigateTo({ url: '/pages/moments' })
    return
  }
  if (label !== 'chats') {
    uni.navigateTo({ url: screenUrl({ calls: 45, me: 53 }[label]) })
    return
  }
  tab.value = label
  closeSearch()
}

function openSearch() {
  uni.navigateTo({ url: '/pages/chat-directory?mode=search' })
}

function openPinned() {
  if(socialConfigured){pinnedOnly.value=!pinnedOnly.value;return}
  uni.navigateTo({ url: '/pages/chat-directory?mode=pinned' })
}

function toggleTheme() {
  theme.value = theme.value === 'light' ? 'dark' : 'light'
  uni.setStorageSync('globalchat.theme', theme.value)
}

function toggleLanguage() {
  locale.value = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN'
  uni.setStorageSync('globalchat.locale', locale.value)
}

function openShortcut(key: (typeof shortcuts)[number]['label']) {
  menuOpen.value = false
  if (key === 'contacts' || key === 'newChat') {
    uni.navigateTo({ url: '/pages/chat-contacts?mode=' + (key === 'contacts' ? 'list' : 'add') })
    return
  }
  if (key === 'groups') {
    uni.navigateTo({ url: '/pages/chat-groups?mode=list' })
    return
  }
  if (key === 'scan') {
    uni.navigateTo({ url: screenUrl(41) })
    return
  }
  showMock(copy.value[key])
}

function showMock(label: string) {
  menuOpen.value = false
  uni.showModal({ title: label, content: copy.value.toast, confirmText: copy.value.confirm, showCancel: false })
}

function openConversation(id: string, title: string) {
  if (id === 'notice') {
    uni.navigateTo({ url: screenUrl(65) })
    return
  }
  if (id === 'ting') {
    uni.navigateTo({ url: '/pages/chat-single' })
    return
  }
  if (id === 'product' || id === 'project' || id === 'global') {
    uni.navigateTo({ url: '/pages/chat-single?group=' + id })
    return
  }
  showMock(title)
}

function unreadLabel(count: number) {
  return copy.value.unread.replace('{count}', String(count))
}

function chatLabel(chat: (typeof conversations.value)[number]) {
  return [
    chat.title, chat.preview, chat.time,
    chat.unread && unreadLabel(chat.unread),
    'muted' in chat && copy.value.muted,
    'verified' in chat && copy.value.verified,
    'read' in chat && copy.value.read,
  ].filter(Boolean).join(', ')
}
</script>

<template>
  <view class="chat-home" :class="{ dark: theme === 'dark' }" :style="screenStyles" :aria-label="copy.home">
    <PhoneStatus />
    <view class="toolbar">
      <view class="brand">
        <DesignIcon class="brand-icon" name="brand" :color="colors.blue" />
        <text class="brand-title">GlobalChat</text>
      </view>
      <view class="toolbar-actions">
        <button role="button" class="tool-button search-button" :aria-label="copy.search" @click="openSearch">
          <DesignIcon name="search" :color="colors.heading" />
        </button>
        <button role="button" class="tool-button more-button" :aria-label="copy.more" :aria-expanded="menuOpen" @click="menuOpen = true">
          <DesignIcon name="plus" :color="colors.heading" />
        </button>
      </view>
    </view>

    <template v-if="tab === 'chats'">
      <view v-if="searchOpen" class="search-panel" v-search-label="copy.searchLabel">
        <DesignIcon name="search" :color="colors.muted" />
        <input v-model="query" class="search-field" :focus="true" :placeholder="copy.searchPlaceholder" :aria-label="copy.searchLabel" confirm-type="search" @keydown.esc="closeSearch">
        <button role="button" class="inline-button" @click="closeSearch">{{ copy.cancel }}</button>
      </view>
      <view class="shortcuts" :aria-label="copy.shortcuts">
        <button role="button" v-for="item in shortcuts" :key="item.label" class="shortcut" @click="openShortcut(item.label)">
          <svg class="shortcut-icon" aria-hidden="true">
            <svg x="50%" transform="translate(-15 0)" width="30" height="30" viewBox="0 0 24 24" v-html="icons[item.icon]" />
          </svg>
          <text>{{ copy[item.label] }}</text>
        </button>
      </view>
      <button role="button" class="pinned" :aria-pressed="pinnedOnly" @click="openPinned">
        <svg class="pinned-outline" aria-hidden="true"><rect width="100%" height="100%" rx="12" :fill="pinnedOnly ? colors.tile : colors.surface" /></svg>
        <DesignIcon class="bookmark" name="bookmark" :color="colors.blue" />
        <text>{{ copy.pinned }}</text>
        <DesignIcon class="chevron" name="chevron" :color="colors.muted" />
      </button>

      <scroll-view class="chat-list" scroll-y :show-scrollbar="false" :aria-label="copy.list">
        <template v-if="socialConfigured">
          <view v-if="!loggedIn" class="empty">
            <text>请先登录真实账号，查看服务端会话</text>
            <button class="inline-button" @click="openAuthLogin()">立即登录</button>
          </view>
          <view v-if="pinnedOnly && loggedIn" class="gc-pin-filter"><text>仅显示置顶会话</text><button id="gc-pin-show-all" @click="pinnedOnly=false">显示全部</button></view>
          <button v-for="room in realQuery" :key="room.id" :id="'gc-room-'+room.id.replace(':','-')" role="button" class="chat-row" :class="{ 'gc-room-pinned': room.pinnedAt>0 }"
            :aria-label="room.title + ' ' + room.preview" @click="openRealRoom(room)">
            <ChatAvatar :label="room.initial" :color="room.color" />
            <view class="chat-summary"><view class="title-line"><text class="chat-title">{{ room.title }}</text><text v-if="room.pinnedAt" class="gc-pin-label" :id="'gc-pin-label-'+room.id.replace(':','-')">置顶</text></view><text class="chat-preview">{{ room.preview }}</text></view>
            <view class="chat-meta"><text class="time">{{ room.time }}</text>
              <text v-if="room.unread" class="unread">{{ room.unread }}</text>
            </view>
          </button>
          <view v-if="loggedIn && !realQuery.length" class="empty">暂无真实会话，先添加好友或创建群聊</view>
        </template>
        <template v-else>
        <button role="button" v-for="chat in conversations" :key="chat.id" class="chat-row" :aria-label="chatLabel(chat)" @click="openConversation(chat.id, chat.title)">
          <svg class="row-divider" aria-hidden="true"><line x1="0" x2="100%" y1="1" y2="1" :stroke="colors.line" /></svg>
          <ChatAvatar v-if="locale === 'zh-CN'" :label="chat.initial" :color="chat.color" />
          <view v-else class="avatar" :class="chat.icon">
            <svg class="avatar-background" viewBox="0 0 50 50" aria-hidden="true"><circle cx="25" cy="25" r="25" :fill="chat.color" /></svg>
            <DesignIcon :name="chat.icon" color="#fff" />
          </view>
          <view class="chat-summary">
            <view class="title-line">
              <text class="chat-title">{{ chat.title }}</text>
            </view>
            <text class="chat-preview">{{ chat.preview }}</text>
          </view>
          <view class="chat-meta">
            <text class="time">{{ chat.time }}</text>
            <text v-if="chat.unread" class="unread" :class="{ multiple: chat.unread > 9 }">{{ chat.unread }}</text>
            <text v-else-if="'read' in chat" class="read" aria-hidden="true">✓✓</text>
          </view>
        </button>
        <view v-if="!conversations.length" class="empty" role="status">{{ copy.empty }}</view>
        </template>
      </scroll-view>
    </template>

    <view v-else class="placeholder">
      <DesignIcon :name="tabs.find(item => item.label === tab)?.icon ?? 'chat'" :color="colors.blue" />
      <text class="placeholder-title">{{ copy[tab] }}</text>
      <text>{{ copy.planned }}</text>
      <view class="placeholder-actions">
        <button role="button" class="inline-button" @click="toggleTheme">{{ copy.theme }}</button>
        <button role="button" class="inline-button" :aria-label="copy.language" @click="toggleLanguage">中 / EN</button>
      </view>
    </view>

    <view class="bottom-nav" role="navigation" :aria-label="copy.navigation">
      <!-- A shared SVG viewport keeps the icons aligned at fractional column centers. -->
      <svg class="nav-icons" aria-hidden="true">
        <svg v-for="(item, index) in tabs" :key="item.label" :x="`${10 + index * 20}%`"
          :transform="`translate(${-15 - index * 0.85} 0)`" width="26" height="26" viewBox="0 0 24 24"
          :style="{ color: tab === item.label ? colors.blue : colors.muted }" v-html="icons[item.icon]" />
      </svg>
      <button role="button" v-for="item in tabs" :key="item.label" class="nav-tab" :class="{ active: tab === item.label }"
        :aria-current="tab === item.label ? 'page' : undefined"
        :aria-label="item.label === 'chats' ? `${copy.chats}, ${unreadLabel(totalUnread)}` : copy[item.label]"
        @click="selectTab(item.label)">
        <view class="tab-icon">
          <text v-if="item.label === 'chats'" class="nav-unread">{{ totalUnread }}</text>
        </view>
        <text class="tab-label">{{ copy[item.label] }}</text>
      </button>
    </view>
    <PhoneStatus bottom />

    <view v-if="menuOpen" class="sheet-backdrop" @click.self="menuOpen = false" @keydown.esc="menuOpen = false">
      <view class="sheet" role="dialog" aria-modal="true" :aria-label="copy.sheetTitle">
        <text class="sheet-title">{{ copy.sheetTitle }}</text>
        <button role="button" v-for="item in shortcuts" :key="item.label" @click="openShortcut(item.label)">{{ copy[item.label] }}</button>
        <button role="button" @click="toggleTheme">
          <DesignIcon name="moon" :color="colors.blue" />{{ copy.theme }}
        </button>
        <button role="button" :aria-label="copy.language" @click="toggleLanguage">中 / EN</button>
        <button role="button" class="inline-button" @click="menuOpen = false">{{ copy.cancel }}</button>
      </view>
    </view>
  </view>
</template>

<style src="./chat-home.scss" lang="scss">
.gc-room-pinned{background:var(--tile,#eef4ff)}
.gc-pin-label{font-size:11px;color:var(--blue,#2563eb);margin-left:6px;flex-shrink:0}
.gc-pin-filter{display:flex;align-items:center;justify-content:space-between;padding:6px 12px;font-size:12px}
.gc-pin-filter button{font-size:12px;margin:0}
</style>
