<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import PhoneStatus from '../components/PhoneStatus.vue'
import DesignIcon from '../components/DesignIcon.vue'
import type { IconName } from '../theme/icons'
import { socialConfigured,currentAccount,socialErrorText,loadFriends,loadGroups,loadForwardSource,createForwardOperation,type ChatMessage,type ForwardConversation } from '../services/social-client'

const titles = { picker:'附件选择', image:'图片预览', file:'文件预览', forward:'消息转发', settings:'单聊设置', media:'聊天文件与媒体' }
type Mode = keyof typeof titles
const mode = ref<Mode>('picker')
const query = ref('')
const original = ref(true)
const muted = ref(false)
const pinned = ref(false)
const selected = ref<number[]>([0,3])
const recipients = ref<string[]>(['张婷'])
const forwardMessage=ref<ChatMessage|null>(null)
const forwardRows=ref<{key:string;name:string;kind:'dm'|'group';id:string}[]>([])
const forwardTarget=ref('')
const forwardLoading=ref(false)
const forwardBusy=ref(false)
const forwardError=ref('')
const forwardRetry=ref(false)
let forwardSource:ForwardConversation|null=null
let forwardId=0
let forwardOwner=''
let forwardActive=true
let operation:(()=>Promise<void>)|null=null
const visibleForwardRows=computed(()=>forwardRows.value.filter(row=>row.name.toLowerCase().includes(query.value.trim().toLowerCase())))
async function prepareForward(){
  if(!forwardSource || !forwardId || !currentAccount()) {forwardError.value='请从真实消息重新选择转发';return}
  forwardOwner=currentAccount()
  forwardLoading.value=true
  forwardError.value=''
  try{
    const [message,friends,groups]=await Promise.all([loadForwardSource(forwardSource,forwardId),loadFriends(),loadGroups()])
    if(!forwardActive || currentAccount()!==forwardOwner)return
    if(message.recalled_at_ms){forwardMessage.value=null;forwardRows.value=[];forwardError.value='原消息已撤回';return}
    forwardMessage.value=message
    forwardRows.value=[...friends.map(f=>({kind:'dm' as const,id:f.username,key:'dm:'+f.username,name:f.remark||f.username})),...groups.map(g=>({kind:'group' as const,id:g.id,key:'group:'+g.id,name:g.name}))]
  }catch(error){if(forwardActive)forwardError.value=socialErrorText(error)}
  finally{forwardLoading.value=false}
}
function selectForward(key:string){
  if(forwardBusy.value || forwardRetry.value)return
  forwardTarget.value=key
  operation=null
}
async function confirmForward(){
  if(forwardBusy.value || !forwardMessage.value || !forwardSource || currentAccount()!==forwardOwner)return
  const target=forwardRows.value.find(row=>row.key===forwardTarget.value)
  if(!target)return
  forwardBusy.value=true
  forwardError.value=''
  try{
    if(!operation)operation=createForwardOperation(forwardSource,forwardId,{kind:target.kind,id:target.id})
    forwardRetry.value=true
    await operation()
    if(!forwardActive || currentAccount()!==forwardOwner)return
    uni.showToast({title:'已转发',icon:'success'})
    back()
  }catch(error){if(forwardActive)forwardError.value=socialErrorText(error)}
  finally{forwardBusy.value=false}
}
onShow(()=>{
  if(socialConfigured && mode.value==='forward' && forwardOwner && currentAccount()!==forwardOwner){
    forwardMessage.value=null;forwardRows.value=[];forwardTarget.value='';operation=null;forwardError.value='账号已变化，请重新选择消息'
  }
})
onUnload(()=>{forwardActive=false;operation=null})

const contacts = [['张婷','最近联系人'],['产品研发群','12 位成员'],['王浩','项目组'],['海外市场群','26 位成员']]
const colors = ['#7cb9e6','#abcae6','#739dcc','#96c3d5','#a4b1cd','#76b6b4','#e6b78a','#bdaed7','#94bde8','#96c3d5','#c6a4a6','#7faacd']
const mountains = [0,3,6,9]
const filtered = computed(() => contacts.filter(([name]) => name.includes(query.value.trim())))
const files: { title:string; note:string; icon:IconName; target?:Mode }[] = [
  {title:'产品方案_v3.2.pdf',note:'12.4 MB · 今日 09:45',icon:'bookmark',target:'file'},
  {title:'项目里程碑.png',note:'2.8 MB · 昨天',icon:'grid',target:'image'},
  {title:'会议纪要.docx',note:'352 KB · 昨天',icon:'bookmark',target:'file'},
  {title:'语音记录 00:23',note:'23 秒 · 11 月 20 日',icon:'mic'},
]
const settings: {title:string; note:string; icon:IconName; target?:Mode}[] = [
  {title:'聊天对象',note:'张婷 · 产品设计师',icon:'user'},
  {title:'查看聊天文件',note:'图片、视频、文件与链接',icon:'grid',target:'media'},
  {title:'消息免打扰',note:'关闭',icon:'mic'},
  {title:'聊天置顶',note:'当前未置顶',icon:'bookmark'},
  {title:'聊天背景',note:'默认浅蓝色',icon:'grid'},
]
onLoad(options => {
  if (options?.mode && Object.hasOwn(titles, options.mode)) mode.value = options.mode as Mode
  if(socialConfigured && mode.value==='forward'){
    const kind=options?.source_kind,id=options?.source_id,mid=Number(options?.message_id)
    if((kind==='dm'||kind==='group') && typeof id==='string' && Number.isSafeInteger(mid) && mid>0){forwardSource={kind,id};forwardId=mid}
    void prepareForward()
  }
})
function toggleOriginal(event: Event) { original.value = (event as CustomEvent<{value: boolean}>).detail.value }
function togglePhoto(index: number) {
  selected.value = selected.value.includes(index) ? selected.value.filter(item => item !== index) : [...selected.value,index]
}
function toggleRecipient(name: string) {
  recipients.value = recipients.value.includes(name) ? recipients.value.filter(item => item !== name) : [...recipients.value,name]
}
function go(target: Mode) { uni.navigateTo({url:'/pages/chat-tools?mode='+target}) }
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({url:'/pages/chat-single'})
}
function mock(title: string) { uni.showToast({title,icon:'none'}) }
function activate(item: typeof settings[number]) {
  if (item.target) go(item.target)
  else if (item.title === '消息免打扰') muted.value = !muted.value
  else if (item.title === '聊天置顶') pinned.value = !pinned.value
  else mock(item.title+' · 演示')
}
</script>

<template>
  <view class="tools" :class="{ dark: mode === 'image' }">
    <PhoneStatus />
    <view class="tools-header">
      <button aria-label="返回" @click="back"><text v-if="mode === 'image'">×</text><DesignIcon v-else class="back" name="chevron" color="#20354f" /></button>
      <text>{{ mode === 'image' ? '' : titles[mode] }}</text>
      <button v-if="mode !== 'image'" class="header-action" aria-label="更多" @click="mock('更多选项 · 演示')"><DesignIcon name="more" color="#20354f" /></button>
      <text v-else class="header-action counter">1 / 8</text>
    </view>

    <template v-if="mode === 'image'">
      <view class="image-frame">
        <image src="/static/chat/mountain-preview.webp" mode="scaleToFill" />
        <text>项目讨论截图 · 今天 09:55</text>
      </view>
      <view class="image-actions"><button v-for="(icon,i) in (['bookmark','grid','user','more'] as const)" :key="icon" :aria-label="['收藏','相册','转发','更多'][i]" @click="i === 2 ? go('forward') : mock('图片操作 · 演示')"><DesignIcon :name="icon" color="white" /></button></view>
    </template>

    <template v-else-if="mode === 'picker'">
      <scroll-view class="tools-body" scroll-y>
        <view class="section"><view><text class="bold">最近照片</text><text class="hint">已选择 {{ selected.length }} 张 · 支持多选</text></view><button @click="mock('当前相册：最近照片')">相册 ▼</button></view>
        <view class="gallery">
          <button v-for="(color,index) in colors" :key="index" :style="{backgroundColor:color}" :aria-label="'照片 ' + (index+1)" :aria-pressed="selected.includes(index)" @click="togglePhoto(index)">
            <image v-if="mountains.includes(index)" src="/static/chat/mountain.png" mode="aspectFill" />
            <view v-else class="portrait"><text/><text/></view>
            <text class="check" :class="{ checked:selected.includes(index) }">{{ selected.includes(index) ? '✓' : '' }}</text>
            <text v-if="index === 4 || index === 8" class="duration">0:18</text>
          </button>
        </view>
      </scroll-view>
      <view class="picker-footer">
        <view class="switch-line"><text>原图发送</text><switch :checked="original" color="#247dfa" @change="toggleOriginal" /></view>
        <view class="buttons"><button class="soft" :disabled="!selected.length" @click="go('image')">预览 ({{ selected.length }})</button><button class="primary" :disabled="!selected.length" @click="mock('已模拟发送 '+selected.length+' 张照片')">发送 ({{ selected.length }})</button></view>
      </view>
    </template>

    <scroll-view v-else class="tools-body" scroll-y>
      <template v-if="mode === 'file'">
        <view class="file-card"><text class="pdf">PDF</text><text class="filename">产品方案_v3.2.pdf</text><text class="hint">12.4 MB · PDF 文件</text><text class="hint file-source">来自 张婷 · 今天 09:45</text></view>
        <button class="primary" @click="mock('PDF 预览 · 演示')">打开预览</button>
        <button class="soft" @click="mock('保存到文件 · 演示')">保存到文件</button>
        <text class="hint file-foot">文件来源与下载状态由示例数据模拟</text>
      </template>
      <template v-if="mode === 'forward' && socialConfigured">
        <view v-if="forwardMessage" class="quote"><text class="hint">转发内容</text><text>{{ forwardMessage.body || forwardMessage.attachment?.filename || '媒体消息' }}</text></view>
        <text v-if="forwardLoading" class="hint">正在读取真实消息和会话…</text>
        <view class="contact-search"><DesignIcon name="search" color="#8499b5"/><input v-model="query" :disabled="forwardBusy || forwardRetry" placeholder="搜索好友或群组"></view>
        <button v-for="row in visibleForwardRows" :key="row.key" :id="'gc-forward-target-'+row.key" class="tool-row" :disabled="forwardBusy || forwardRetry" @click="selectForward(row.key)"><view class="row-icon"><DesignIcon name="user" color="#247dfa"/></view><view class="row-content"><text class="bold">{{ row.name }}</text><text class="hint">{{ row.kind==='group'?'群聊':row.id }}</text></view><text class="select-mark" :class="{chosen:forwardTarget===row.key}">{{ forwardTarget===row.key?'✓':'' }}</text></button>
        <text v-if="!forwardLoading && !forwardRows.length" class="hint">暂无可转发的好友或群组</text>
        <text v-if="forwardError" role="alert" class="hint">{{ forwardError }}</text>
        <button id="gc-forward-confirm" class="primary" :disabled="forwardLoading || forwardBusy || !forwardTarget || !forwardMessage" @click="confirmForward">{{ forwardBusy?'正在转发…':forwardRetry?'重试转发':'确认转发' }}</button>
      </template>
      <template v-else-if="mode === 'forward'">
        <view class="contact-search"><DesignIcon name="search" color="#8499b5"/><input v-model="query" placeholder="搜索联系人或群组" placeholder-style="color:#8a9bb2"></view>
        <button v-for="[name,note] in filtered" :key="name" class="tool-row" @click="toggleRecipient(name)"><view class="row-icon"><DesignIcon name="user" color="#247dfa"/></view><view class="row-content"><text class="bold">{{ name }}</text><text class="hint">{{ note }}</text></view><text class="select-mark" :class="{chosen:recipients.includes(name)}">{{ recipients.includes(name) ? '✓' : '' }}</text></button>
        <view class="quote"><text class="hint">转发内容</text><text>收到，内容很详细。整体没问题。</text></view>
        <button class="primary" :disabled="!recipients.length" @click="mock('已模拟转发')">发送给 {{ recipients.length }} 位联系人</button>
      </template>
      <template v-if="mode === 'settings' || mode === 'media'">
        <view class="section"><view><text class="bold">{{ mode === 'settings' ? '偏好与安全控制' : '最近' }}</text><text class="hint">{{ mode === 'settings' ? '开关与参数均为设计预设' : '本地缓存列表' }}</text></view><button v-if="mode === 'media'" @click="mock('筛选 · 演示')">筛选</button></view>
        <button v-for="item in (mode === 'settings' ? settings : files)" :key="item.title" class="tool-row" @click="activate(item)"><view class="row-icon"><DesignIcon :name="item.icon" color="#247dfa"/></view><view class="row-content"><text class="bold">{{ item.title }}</text><text class="hint">{{ item.title === '消息免打扰' && muted ? '开启' : item.title === '聊天置顶' && pinned ? '已置顶' : item.note }}</text></view><DesignIcon name="chevron" color="#879bb5"/></button>
      </template>
    </scroll-view>
    <PhoneStatus bottom />
  </view>
</template>

<style scoped lang="scss">
.tools { --toolbar:#f5f8ff; --nav:#f5f8ff; height:100dvh; max-width:480px; margin:auto; display:flex; flex-direction:column; background:#f5f8ff; color:#14233c; font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Noto Sans CJK SC',sans-serif; }
button { color:inherit; padding:0; margin:0; border:0; line-height:normal; background:transparent; &::after{border:0;} }
.tools-header { flex:0 0 58px; display:flex;align-items:center;gap:11px;padding:0 17px;background:white;font-size:17px;font-weight:700;.back{transform:scaleX(-1);} }
.header-action {margin-left:auto;}
.tools-body {height:0;flex:1;box-sizing:border-box;padding:24px 15px;}
.section {display:flex;align-items:flex-start;justify-content:space-between;margin:7px 2px 9px;button{font-size:11px;color:#247dfa;font-weight:700;} }
.bold {display:block;font-size:14px;font-weight:700;}
.hint {display:block;font-size:11px;line-height:1.55;color:#8b9db6;}
.gallery {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;button{overflow:hidden;position:relative;aspect-ratio:1;border-radius:10px;}image{width:100%;height:100%;}}
.check {position:absolute;top:8px;right:8px;border-radius:50%;background:white;width:22px;height:22px;color:white;font-size:13px;display:grid;place-items:center;}
.check.checked {background:#247dfa;}
.portrait {position:absolute;inset:14% 15% 12%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;text {display:block;background:#e9f0fc;width:58%;aspect-ratio:1;border-radius:50%;}text+text{width:90%;height:35%;border-radius:8px;background:white;}}
.duration {position:absolute;bottom:5px;right:5px;background:#17334d;border-radius:9px;padding:3px;color:white;font-size:9px;}
.picker-footer {background:white;padding:3px 16px 28px;}
.switch-line {display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#667997;margin-bottom:5px;switch{transform:scale(.72);transform-origin:right;}}
.buttons {display:grid;grid-template-columns:1fr 2.7fr;gap:16px;button{margin:0;}}
.primary,.soft {width:100%;border-radius:14px;min-height:49px;font-size:14px;font-weight:700;background:#247dfa;color:white;margin-bottom:11px;}
.soft {background:#e3efff;color:#247dfa;}
button[disabled]{opacity:.45;}
.dark {--toolbar:#111c2f;--nav:#111c2f;background:#111c2f;color:white;.tools-header {background:transparent;font-size:27px;}.counter{font-size:12px;color:#aab9d1;}}
.image-frame {flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:24px;padding:0 12px;font-size:11px;color:#aab9d1;image{width:100%;height:46.6dvh;border-radius:9px 9px 0 0;}}
.image-actions {display:flex;justify-content:space-around;padding:18px 9px 36px;button{display:grid;place-items:center;background:#223753;border-radius:50%;width:52px;height:52px;}}
.file-card {border-radius:19px;background:white;text-align:center;padding:25px 16px 16px;margin:5px 3px 44px;}
.pdf {display:grid;place-items:center;margin:0 auto 25px;width:74px;height:91px;border-radius:18px;background:#fff0eb;color:#ff524f;font-size:18px;font-weight:700;}
.filename {display:block;font-weight:700;font-size:17px;margin-bottom:8px;}
.file-source {border-top:1px solid #edf1f8;margin-top:36px;padding-top:17px;text-align:left;}
.file-foot {padding:20px 8px;}
.contact-search,.tool-row,.quote {display:flex;align-items:center;gap:11px;background:white;border-radius:13px;padding:9px 12px;margin:0 0 10px;box-sizing:border-box;width:100%;text-align:left;}
.contact-search {min-height:48px;margin-bottom:24px;input{flex:1;font-size:12px;}}
.tool-row {min-height:56px;.design-icon{width:21px;height:21px;}}
.row-icon {width:38px;height:38px;flex:none;display:grid;place-items:center;border-radius:10px;background:#e5f1ff;}
.row-content {flex:1;min-width:0;}
.select-mark {border:1px solid #247dfa;color:white;border-radius:50%;display:grid;place-items:center;width:23px;height:23px;}
.select-mark.chosen {background:#247dfa;}
.quote {display:block;font-size:13px;min-height:92px;margin:68px 0 46px;padding:16px;.hint{margin-bottom:7px;}}
</style>
