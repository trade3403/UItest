import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const path=join(process.argv[2],'src/pages/chat-contacts.vue')
let s=readFileSync(path,'utf8')
function replace(a,b){if(!s.includes(a))throw Error('forest anchor missing: '+a);s=s.replace(a,()=>b)}
replace("list:'通讯录主页'","list:'通讯录'")
replace('<button aria-label="返回" @click="back">','<button v-if="mode !== \'list\'" aria-label="返回" @click="back">')
replace("['requests', 'groups', 'tags'].includes(row[2] || '')","['requests', 'groups', 'tags'].includes(row[2] || '')")
replace("mode === 'list' || mode === 'blocked' || searching","mode === 'list' || mode === 'blocked' || (searching && mode !== 'add')")
replace("mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : shownRows","mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : mode === 'add' ? shownRows.filter(row => row[2] !== 'id') : shownRows")
replace('<text v-if="!shownRows.length && !(mode === \'requests\' && authenticated) || mode === \'requests\' && authenticated && !incoming.length && !outgoing.length" class="hint">暂无匹配结果</text>', '<view v-if="mode === \'requests\' && authenticated && !incoming.length && !outgoing.length" class="forest-request-empty"><DesignIcon name="user" color="#275b4d" /><text class="title">暂无好友申请</text><text class="hint">新的好友申请将在这里显示</text><button @click="go(\'add\')">添加好友</button></view><text v-else-if="!shownRows.length && mode !== \'requests\'" class="hint">暂无匹配结果</text>')
replace("color=\"#243955\"","color=\"#20352f\"")
s=s.replaceAll('color="#243955"','color="#20352f"')
s=s.replace("i===1 ? blue : '#8a9bb2'","i===1 ? blue : '#586a61'")
s += `\n<style scoped>
.contacts[data-friend-mode="list"] .directory-header {justify-content:flex-start;background:white;}
.contacts[data-friend-mode="list"] .directory-header > text {flex:1; font-size:18px;font-weight:600;}
.contacts:not([data-friend-mode="application"]) .group-row {min-width:0;}
.contacts:not([data-friend-mode="application"]) .group-row .title {font-weight:600;}
.contacts .forest-request-empty {display:flex;flex-direction:column;align-items:center;gap:12px;padding:24px 16px;background:white;border-radius:12px;text-align:center;}
.contacts .forest-request-empty .title {font-size:16px;font-weight:600;}
.contacts .forest-request-empty button {background:#275b4d;color:white;min-height:44px;padding:0 24px;border-radius:10px;font-size:14px;}
.contacts .directory-shortcuts button {min-height:52px;}
.contacts .contacts-add .group-section {margin:16px 0 10px;}
.contacts .contacts-add .friend-id-form label {width:100%;min-width:0;}
.contacts .contacts-add .friend-id-form input {box-sizing:border-box;width:100%;}
.contacts .group-tabs button {min-width:0; font-size:12px;}
@media(max-width:359px){.contacts .group-tabs button{font-size:11px;} .contacts:not([data-friend-mode="application"]) .group-body{padding-inline:12px;}}
</style>\n`
writeFileSync(path,s)
