<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import type { IconName } from '../theme/icons'

const blue = '#247DFA'
const pinned = ref(false)
const editing = ref(false)
const query = ref('')
const recent = ref(['产品研发', '张婷', '项目文件'])
const categories: { label: string; hint: string; icon: IconName }[] = [
  { label: '聊天记录', hint: '文字、链接', icon: 'smile' },
  { label: '联系人', hint: '名称与备注', icon: 'user' },
  { label: '群组', hint: '群名称和公告', icon: 'group' },
  { label: '文件', hint: '文档和附件', icon: 'bookmark' },
]
const rows = ref([
  { name: '产品研发群', description: '李明：明天开始新版本测试', initial: '产', color: '#68a9ed', unread: 12 },
  { name: 'GlobalChat 公告', description: '今晚 23:00 计划升级维护', initial: 'G', color: '#fdba45', unread: 3 },
  { name: '张婷', description: '会议纪要已整理完成', initial: '张', color: '#e79b9d', unread: 0 },
])
const results = computed(() => {
  const term = query.value.trim().toLowerCase()
  return rows.value.filter(row => (row.name + row.description).toLowerCase().includes(term))
})
onLoad(options => { pinned.value = options?.mode === 'pinned' })
function open(name: string) {
  if (name === '张婷') uni.navigateTo({ url: '/pages/chat-single' })
  else uni.showModal({ title: name, content: '模拟会话', showCancel: false })
}
function reorder(index: number) {
  if (index <= 0) return
  const [row] = rows.value.splice(index, 1)
  rows.value.splice(index - 1, 0, row)
}
</script>

<template>
  <view class="directory">
    <PhoneStatus />
    <view class="directory-header">
      <button aria-label="返回" @click="uniBack"><DesignIcon name="chevron" color="#243955" /></button>
      <text>{{ pinned ? '置顶消息' : '全局搜索' }}</text>
      <button class="more" aria-label="更多" @click="pinned ? editing = !editing : query = ''"><DesignIcon name="more" color="#243955" /></button>
    </view>
    <scroll-view class="directory-body" scroll-y>
      <template v-if="pinned">
        <view class="section-title">置顶的聊天<button @click="editing = !editing">{{ editing ? '完成排序' : '编辑排序' }}</button></view>
        <text class="hint">按你设置的顺序显示</text>
        <view v-for="(row, index) in rows" :key="row.name" class="pinned-row" @click="editing ? reorder(index) : open(row.name)">
          <ChatAvatar :label="row.initial" :color="row.color" :size="54" />
          <view class="description"><text class="name">{{ row.name }}</text><text class="hint">{{ row.description }}</text></view>
          <view class="pin-side">
            <DesignIcon name="bookmark" :color="blue" />
            <text v-if="row.unread" class="badge">{{ row.unread }}</text>
          </view>
        </view>
        <view class="pin-note"><DesignIcon name="bookmark" :color="blue" /><view><text class="name">管理置顶顺序</text><text class="hint">长按会话拖动，最多支持 20 个置顶</text></view></view>
      </template>
      <template v-else>
        <view class="search"><DesignIcon name="search" color="#8194af" /><input v-model="query" placeholder="搜索会话、联系人、消息内容…" placeholder-style="color:#8194af" confirm-type="search" /></view>
        <template v-if="!query.trim()">
          <view class="section-title">最近搜索<button @click="recent = []">清除</button></view>
          <view class="chips"><button v-for="item in recent" :key="item" @click="query = item"><DesignIcon name="search" color="#8194af" />{{ item }}</button></view>
          <view class="section-title">分类搜索</view>
          <view class="categories">
            <button v-for="item in categories" :key="item.label" @click="query = item.label">
              <view class="tile"><DesignIcon :name="item.icon" :color="blue" /></view>
              <view><text class="name">{{ item.label }}</text><text class="hint">{{ item.hint }}</text></view>
            </button>
          </view>
          <view class="section-title popular">热门搜索</view>
          <text class="hint">根据近期搜索推荐</text>
          <button class="popular-row" v-for="item in ['GlobalChat 发布计划', '团队协作']" :key="item" @click="query = item"><view class="tile"><DesignIcon :name="item === '团队协作' ? 'group' : 'search'" :color="blue" /></view><view class="description"><text class="name">{{ item }}</text><text class="hint">{{ item === '团队协作' ? '群组 · 5 位共同联系人' : '消息 · 共 12 条相关结果' }}</text></view><DesignIcon name="chevron" color="#8194af" /></button>
        </template>
        <template v-else>
          <view class="section-title">搜索结果<button @click="query = ''">清除</button></view>
          <button v-for="row in results" :key="row.name" class="popular-row" @click="open(row.name)"><ChatAvatar :label="row.initial" :color="row.color" :size="40" /><view class="description"><text class="name">{{ row.name }}</text><text class="hint">{{ row.description }}</text></view></button>
          <text v-if="!results.length" class="hint">没有找到匹配的聊天</text>
        </template>
      </template>
    </scroll-view>
    <button v-if="pinned" class="done" @click="editing = false">完成编辑</button>
    <PhoneStatus bottom />
  </view>
</template>

<script lang="ts">
export default { methods: { uniBack() { if (getCurrentPages().length > 1) uni.navigateBack(); else uni.reLaunch({ url: '/pages/chat-home' }) } } }
</script>

<style scoped lang="scss">
.directory { --toolbar:#f5f8ff; --nav:#f5f8ff; display:flex; flex-direction:column; height:100dvh; max-width:480px; margin:auto; background:#f5f8ff; color:#14233c; font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Noto Sans CJK SC',sans-serif; }
button { display:flex; align-items:center; text-align:left; color:inherit; background:transparent; padding:0; margin:0; border:0; line-height:normal; font:inherit; &::after { border:0; } }
.directory-header { height:58px; flex:none; background:#fff; display:flex; align-items:center; gap:10px; padding:0 16px; font-weight:700; font-size:18px; button:first-child { transform:scaleX(-1); } .more { margin-left:auto; } }
.directory-body { flex:1; height:0; box-sizing:border-box; padding:14px 16px; }
.search { height:42px; background:#fff; border-radius:14px; display:flex; align-items:center; padding:0 13px; gap:9px; input { flex:1; min-width:0; font-size:13px; } }
.section-title { display:flex; align-items:center; justify-content:space-between; margin-top:14px; margin-bottom:5px; font-size:15px; font-weight:700; button { color:#247dfa; font-size:12px; } }
.hint { display:block; color:#889bb4; font-size:11px; line-height:1.55; }
.chips { display:flex; gap:7px; margin:9px 0 20px; button { flex:1; min-width:0; gap:5px; border-radius:12px; padding:5px 8px; white-space:nowrap; background:#edf3fd; font-size:11px; } .design-icon { width:16px;height:16px; } }
.categories { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:11px; button { min-height:89px; border-radius:15px; background:white; gap:9px; padding:10px; align-items:flex-start; } }
.tile { display:grid; place-items:center; width:40px; height:40px; flex:none; border-radius:10px; background:#e7f2ff; }
.name { display:block; font-size:14px; font-weight:700; margin:3px 0 5px; }
.popular { margin-top:42px; }
.popular-row,.pinned-row { width:100%; display:flex; align-items:center; gap:11px; background:#fff; border-radius:15px; padding:11px; box-sizing:border-box; margin-bottom:10px; }
.pinned-row { min-height:87px; margin-top:10px; }
.description { flex:1; min-width:0; }
.pin-side { display:grid; justify-items:center; gap:4px; margin-right:11px; .design-icon { width:20px; height:20px; } }
.badge { background:#ff4964; color:#fff; border-radius:20px; min-width:24px; font-size:10px; line-height:22px; text-align:center; }
.pin-note { display:flex; gap:12px; border-radius:14px; background:#e8f1fc; padding:14px; margin-top:42px; min-height:56px; }
.done { justify-content:center; background:#e2eeff; color:#247dfa; border-radius:14px; min-height:47px; margin:0 16px 78px; font-weight:700; font-size:14px; }
</style>
