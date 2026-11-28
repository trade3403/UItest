"use strict";
// Fixture-only GlobalChat UI reference. Do not connect it to production services.
(function () {
  var translations = {
    "zh-CN": {
      preview:"主页视觉原型 · 模拟数据", theme:"切换深浅主题", cancel:"取消",
      newChat:"新聊天", groups:"群组", contacts:"联系人", scan:"扫一扫",
      pinned:"置顶消息", empty:"没有找到匹配的聊天", chats:"消息", addressBook:"通讯录",
      discover:"发现", calls:"通话", me:"我",
      planned:"此页面将在主页设计确认后制作。目前仅展示交互占位。",
      sheetTitle:"快捷功能 · 仅演示",
      searchPlaceholder:"搜索聊天和联系人", searchLabel:"搜索模拟会话",
      toast:"设计原型：此操作暂未连接真实服务。",
      mockSearch:"仅搜索本地模拟会话",
      entries:[
        ["产品研发群","李明：新版本已提测，请大家…","10:20","12","group","group",false,false],
        ["GlobalChat 公告","【重要】服务升级通知：今晚…","09:58","3","notice","notice",true,false],
        ["张婷","会议纪要我已经整理好了，稍后…","09:42","","person-a","person",false,true],
        ["项目协作群","王磊：文档已更新到共享盘","昨天","","project","group",false,false],
        ["王浩","这个方案我们下午再对一下？","昨天","","person-b","person",false,true],
        ["海外市场群","Emily: The new plan looks good!","周二","","world","group",false,false]
      ]
    },
    "en-US": {
      preview:"Chat home preview · Mock data",theme:"Switch light/dark",cancel:"Cancel",
      newChat:"New chat",groups:"Groups",contacts:"Contacts",scan:"Scan",
      pinned:"Pinned chats",empty:"No matching chats",chats:"Chats",addressBook:"Contacts",
      discover:"Discover",calls:"Calls",me:"Me",
      planned:"This screen will be designed after the chat home is approved. Preview placeholder only.",
      sheetTitle:"Quick actions · Preview only",
      searchPlaceholder:"Search chats and contacts",searchLabel:"Search mock chats",
      toast:"Design preview: no live service is connected.",
      mockSearch:"Only searches local mock conversations",
      entries:[
        ["Product Team","Li Ming: Latest build is ready…","10:20","12","group","group",false,false],
        ["GlobalChat Notice","[Important] Service upgrade…","09:58","3","notice","notice",true,false],
        ["Ting Zhang","I have finished the meeting notes…","09:42","","person-a","person",false,true],
        ["Project Group","Wang Lei: Docs updated","Yesterday","","project","group",false,false],
        ["Hao Wang","Shall we review the proposal?","Yesterday","","person-b","person",false,true],
        ["Global Marketing","Emily: The new plan looks good!","Tue","","world","group",false,false]
      ]
    }
  };
  var state = {theme:"light",locale:"zh-CN",tab:"chats",query:"",pinned:false};
  var list = document.getElementById("chatList");
  var sheet = document.getElementById("sheetBackdrop");
  var toast = document.getElementById("toast");
  var searchPanel = document.getElementById("searchPanel");
  var searchInput = document.getElementById("searchInput");
  var toastTimer;

  function icon(id) {
    var svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.classList.add("icon");
    var use=document.createElementNS("http://www.w3.org/2000/svg","use");
    use.setAttribute("href","../assets/icons.svg#"+id);
    svg.appendChild(use);
    return svg;
  }
  function node(tag,className,text) {
    var el=document.createElement(tag);
    if(className)el.className=className;
    if(text!==undefined && text!==null)el.textContent=String(text);
    return el;
  }
  function renderList() {
    var entries=translations[state.locale].entries;
    list.replaceChildren();
    var count=0;
    entries.forEach(function (e,index) {
      if(state.pinned && index>1)return;
      if(state.query && (e[0]+" "+e[1]).toLowerCase().indexOf(state.query.toLowerCase())===-1)return;
      count++;
      var row=node("button","chat-row");
      row.type="button";row.setAttribute("aria-label",e[0]+", "+e[1]);
      row.dataset.item=String(index);
      var avatar=node("span","chat-avatar avatar-"+e[4]);
      if(e[5]==="notice"){
        avatar.appendChild(node("span","avatar-glyph","◀"));
      }else avatar.appendChild(icon(e[5]==="group"?"users":"user"));
      row.appendChild(avatar);
      var main=node("span","chat-row-main");
      var titleLine=node("span","chat-title-line");
      titleLine.appendChild(node("span","chat-title",e[0]));
      if(e[6])titleLine.appendChild(node("span","verified","✓"));
      main.appendChild(titleLine);
      main.appendChild(node("span","chat-preview",e[1]));
      row.appendChild(main);
      var meta=node("span","chat-meta");
      meta.appendChild(node("span","chat-time",e[2]));
      if(e[3])meta.appendChild(node("span","unread",e[3]));
      else if(e[7])meta.appendChild(node("span","read-marker","✓✓"));
      else meta.appendChild(node("span",""));
      row.appendChild(meta);list.appendChild(row);
    });
    document.getElementById("emptyState").hidden=count!==0;
  }
  function applyLocale() {
    document.documentElement.lang=state.locale;
    var t=translations[state.locale];
    document.querySelectorAll("[data-i18n]").forEach(function(el) {
      var key=el.dataset.i18n;
      if(t[key])el.textContent=t[key];
    });
    searchInput.placeholder=t.searchPlaceholder;
    searchInput.setAttribute("aria-label",t.searchLabel);
    document.getElementById("otherTabTitle").textContent=t[state.tab==="chats"?"chats":({contacts:"addressBook",discover:"discover",calls:"calls",me:"me"}[state.tab])];
    renderList();
  }
  function showToast(message) {
    toast.textContent=message||translations[state.locale].toast;
    toast.hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(function(){toast.hidden=true;},2500);
  }
  function setTab(tab) {
    state.tab=tab;
    document.querySelectorAll(".tab").forEach(function(el) {
      var active=el.dataset.tab===tab;el.classList.toggle("active",active);
      if(active)el.setAttribute("aria-current","page");
      else el.removeAttribute("aria-current");
    });
    document.getElementById("chatContent").hidden=tab!=="chats";
    document.querySelector(".quick-actions").hidden=tab!=="chats";
    document.getElementById("otherTab").hidden=tab==="chats";
    searchPanel.hidden=true;
    applyLocale();
  }
  function act(action) {
    sheet.hidden=true;
    if(action==="toggle-theme") {
      state.theme=state.theme==="light"?"dark":"light";
      document.body.dataset.theme=state.theme;
      document.querySelector('meta[name="theme-color"]').content=state.theme==="dark"?"#0D1524":"#F7F9FD";
      return;
    }
    if(action==="toggle-language"){state.locale=state.locale==="zh-CN"?"en-US":"zh-CN";applyLocale();return;}
    if(action==="show-search") {
      setTab("chats");searchPanel.hidden=false;searchInput.focus();return;
    }
    if(action==="hide-search") {
      state.query="";searchInput.value="";searchPanel.hidden=true;renderList();return;
    }
    if(action==="show-pinned") {
      state.pinned=!state.pinned;
      document.querySelector(".pinned-entry").setAttribute("aria-pressed",String(state.pinned));
      renderList();return;
    }
    if(action==="open-add"){sheet.hidden=false;return;}
    if(action==="close-sheet"){sheet.hidden=true;return;}
    showToast();
  }
  document.addEventListener("click",function(event) {
    var tab=event.target.closest("[data-tab]");
    if(tab){setTab(tab.dataset.tab);return;}
    var action=event.target.closest("[data-action]");
    if(action){act(action.dataset.action);return;}
    var chat=event.target.closest("[data-item]");
    if(chat){showToast();return;}
    if(event.target===sheet)sheet.hidden=true;
  });
  searchInput.addEventListener("input",function(){state.query=searchInput.value.trim();renderList();});
  document.addEventListener("keydown",function(event) {
    if(event.key==="Escape"){sheet.hidden=true;if(!searchPanel.hidden)act("hide-search");}
  });
  applyLocale();
  setTab("chats");
})();
