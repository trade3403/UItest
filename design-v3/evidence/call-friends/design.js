const screens = ['语音拨出','语音来电','语音通话中','视频通话中','添加好友','好友名片','好友申请','新的朋友'];
const paths = {
  back: '<path d="m15 18-6-6 6-6"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.1"/><path d="m15.2 15.2 4.3 4.3"/>',
  scan: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M3 12h18"/>',
  phone: '<path d="M7 3H4.6C3.7 3 3 3.8 3.1 4.7A18 18 0 0 0 19.3 21c.9.1 1.7-.6 1.7-1.5V17l-5-2-1.7 2a13.5 13.5 0 0 1-7.3-7.3L9 8Z"/>',
  end: '<path d="M3 15v-3c5-5 13-5 18 0v3a1 1 0 0 1-1.2 1l-3-.7a1 1 0 0 1-.8-1v-1.5a10 10 0 0 0-8 0v1.5a1 1 0 0 1-.8 1l-3 .7A1 1 0 0 1 3 15Z"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  speaker: '<path d="M11 5 6 9H3v6h3l5 4Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  camera: '<rect x="3" y="6" width="18" height="13" rx="3"/><circle cx="12" cy="12.5" r="3"/><path d="m8 6 2-2h4l2 2"/>',
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
const photo = (person = 'ting', className = '') => '<img class="photo '+className+'" src="'+person+'.jpg" alt="'+(person === 'ting' ? '张婷' : '王浩')+'">';
const control = (name, label, tone = '') => '<button class="control" type="button"><span class="circle '+tone+'">'+icon(name)+'</span><span>'+label+'</span></button>';
const callControls = [
  control('end','取消','soft-red'),
  control('end','拒绝','red') + control('phone','接听','green'),
  control('mic','静音') + control('speaker','扬声器') + control('end','挂断','red'),
  control('mic','静音') + control('camera','翻转镜头') + control('end','挂断','red')
];
const nav = title => '<header class="nav"><a href="index.html" aria-label="返回设计目录">'+icon('back')+'</a><h1>'+title+'</h1></header>';
const action = (label, link) => link ? '<a class="action" href="?screen='+link+'">'+label+'</a>' : '<button class="action" type="button">'+label+'</button>';
const person = (name, detail, image, actions = '') => '<div class="person">'+photo(image)+'<div class="person-copy"><strong>'+name+'</strong><small>'+detail+'</small></div>'+actions+'</div>';
const call = index => {
  if (index === 3) return '<section class="screen video">'+'<img class="photo remote" src="video.jpg" alt="张婷的视频画面">'+'<div class="video-meta"><h1>张婷</h1><p>02:36</p></div>'+photo('hao','self')+'<div class="controls">'+callControls[index]+'</div></section>';
  const status = ['正在等待接听…','邀请你进行语音通话','02:36'][index];
  return '<section class="screen audio"><header class="brand">GlobalChat</header><div class="identity">'+photo()+'<h1>张婷</h1><p>'+(index < 2 ? icon('phone') : '')+status+'</p></div><div class="controls">'+callControls[index]+'</div></section>';
};
const requestActions = '<div class="row-actions"><button class="mini accept" type="button">同意</button><button class="mini" type="button">拒绝</button></div>';
const friends = [
  '<div class="content"><label class="search">'+icon('search')+'<input value="ting_zhang" aria-label="搜索 GlobalChat ID" placeholder="搜索 GlobalChat ID"></label><button class="scan" type="button">'+icon('scan')+'扫一扫<span>'+icon('back')+'</span></button><h2>搜索结果</h2>'+person('张婷','ting_zhang','ting','<a class="mini" href="?screen=6">查看</a>')+'</div>',
  '<div class="content profile">'+photo()+'<h2>张婷</h2><p>GlobalChat ID：ting_zhang</p>'+action('添加好友',7)+'</div>',
  '<div class="content apply">'+person('张婷','ting_zhang','ting')+'<label for="intro">申请消息</label><div class="message"><textarea id="intro" maxlength="50">你好，我是李明，想加你为 GlobalChat 好友。</textarea><span>30/50</span></div>'+action('发送好友申请')+'</div>',
  '<div class="content requests">'+person('张婷','你好，我们在周六活动见过','ting',requestActions)+person('王浩','你好，我是产品组的王浩','hao',requestActions)+'</div>'
];
function render(index) {
  return index < 4 ? call(index) : '<section class="screen friend">'+nav(screens[index])+friends[index-4]+'</section>';
}
const index = Number(new URLSearchParams(location.search).get('screen')) - 1;
document.querySelector('#app').innerHTML = Number.isInteger(index) && index >= 0 && index < screens.length
  ? render(index)
  : '<section class="gallery"><h1>通话与好友</h1><div class="gallery-grid">'+screens.map((name, i) => '<a href="?screen='+(i+1)+'"><img src="hd/'+(i+1)+'.png" alt=""><span>'+name+'</span></a>').join('')+'</div></section>';
document.querySelectorAll('textarea[maxlength]').forEach(field => {
  const count = () => { field.nextElementSibling.textContent = field.value.length+'/'+field.maxLength; };
  field.addEventListener('input',count);
  count();
});
