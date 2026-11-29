# GlobalChat · 逐页路由与接口对照

本表按 [76 张截图](evidence/hd-gallery/README.md) 编号。路由是 uni-app H5 的 Hash 地址，把 `/#/pages/…` 接到开发服务器地址后使用。源码列指向工程覆盖文件或基线文件，实际渲染代码在运行 `bash design-v3/prepare.sh` 后生成到 `design-v3/.app/src/pages/`。

源码分层、启动配置、接口分组和双账号验收步骤见 [后端对接手册](BACKEND-HANDOFF.md)。A、F、C、M、G、T、P、V 是手册中的接口分组。

| 编号 | 页面／状态 | H5 路由 | 页面源码 | 当前接口或行为 | 截图 |
| --- | --- | --- | --- | --- | --- |
| 1 | 启动页 | `/#/pages/account-access?screen=1&preview=1` | [account-access.vue](pages/account-access.vue) | 启动和进入欢迎页，本地 | [PNG](evidence/hd-gallery/screen-01.png) |
| 2 | 欢迎引导 | `/#/pages/account-access?screen=2` | [account-access.vue](pages/account-access.vue) | 登录／注册导航，本地 | [PNG](evidence/hd-gallery/screen-02.png) |
| 3 | 账号密码登录 | `/#/pages/account-access?screen=3` | [account-access.vue](pages/account-access.vue) | 账号登录，A | [PNG](evidence/hd-gallery/screen-03.png) |
| 4 | 短信验证码登录 | `/#/pages/account-access?screen=4` | [account-access.vue](pages/account-access.vue) | 短信登录演示，暂无前端接入 | [PNG](evidence/hd-gallery/screen-04.png) |
| 5 | 创建账号 | `/#/pages/account-access?screen=5` | [account-access.vue](pages/account-access.vue) | 注册账号，A | [PNG](evidence/hd-gallery/screen-05.png) |
| 6 | 找回密码 | `/#/pages/account-access?screen=6` | [account-access.vue](pages/account-access.vue) | 找回密码演示，暂无前端接入 | [PNG](evidence/hd-gallery/screen-06.png) |
| 7 | 服务条款与隐私 | `/#/pages/account-access?screen=7` | [account-access.vue](pages/account-access.vue) | 条款入口与同意状态；正式条款内容另行提供 | [PNG](evidence/hd-gallery/screen-07.png) |
| 8 | 消息首页 | `/#/pages/chat-home` | [chat-home.vue](pages/chat-home.vue) | 真实会话列表，C | [PNG](evidence/hd-gallery/screen-08.png) |
| 9 | 全局搜索 | `/#/pages/chat-directory?mode=search` | [chat-directory.vue](../original/apps/globalchat_uniapp/src/pages/chat-directory.vue) | 当前搜索结果为演示，暂无全局检索接口接入 | [PNG](evidence/hd-gallery/screen-09.png) |
| 10 | 置顶消息 | `/#/pages/chat-directory?mode=pinned` | [chat-directory.vue](../original/apps/globalchat_uniapp/src/pages/chat-directory.vue) | 置顶排序演示，暂无服务端持久化 | [PNG](evidence/hd-gallery/screen-10.png) |
| 11 | 单聊 | `/#/pages/chat-single` | [chat-single.vue](pages/chat-single.vue) | 私聊历史、发送、附件和通话入口，C、M、V | [PNG](evidence/hd-gallery/screen-11.png) |
| 12 | 最近表情 | `/#/pages/chat-single?panel=recent` | [chat-single.vue](pages/chat-single.vue) | 本地表情选择 | [PNG](evidence/hd-gallery/screen-12.png) |
| 13 | 收藏表情 | `/#/pages/chat-single?panel=favorites` | [chat-single.vue](pages/chat-single.vue) | 收藏表情演示，暂无同步 | [PNG](evidence/hd-gallery/screen-13.png) |
| 14 | GIF 面板 | `/#/pages/chat-single?panel=gif` | [chat-single.vue](pages/chat-single.vue) | GIF 演示，暂无 GIF 服务 | [PNG](evidence/hd-gallery/screen-14.png) |
| 15 | 表情包商店 | `/#/pages/chat-single?panel=store` | [chat-single.vue](pages/chat-single.vue) | 表情商店演示，暂无下载或购买 | [PNG](evidence/hd-gallery/screen-15.png) |
| 16 | 添加到聊天 | `/#/pages/chat-single?panel=attachments` | [chat-single.vue](pages/chat-single.vue) | 真实图片与文件走 M；位置及拍视频等按现有能力 | [PNG](evidence/hd-gallery/screen-16.png) |
| 17 | 录音相关状态 | `/#/pages/chat-single?state=voice` | [chat-single.vue](pages/chat-single.vue) | 设备录音，发送沿用 C、M；需麦克风权限 | [PNG](evidence/hd-gallery/screen-17.png) |
| 18 | 消息长按操作 | `/#/pages/chat-single?state=actions` | [chat-single.vue](pages/chat-single.vue) | 复制用系统剪贴板；撤回、删除、回应等以现有演示逻辑为准 | [PNG](evidence/hd-gallery/screen-18.png) |
| 19 | 附件选择 | `/#/pages/chat-tools?mode=picker` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 独立附件选择器为演示；实际聊天上传看 #16 | [PNG](evidence/hd-gallery/screen-19.png) |
| 20 | 图片预览 | `/#/pages/chat-tools?mode=image` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 图片预览演示；真实聊天附件下载看 M | [PNG](evidence/hd-gallery/screen-20.png) |
| 21 | 文件预览 | `/#/pages/chat-tools?mode=file` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 文件预览／保存操作以截图页现有演示为准 | [PNG](evidence/hd-gallery/screen-21.png) |
| 22 | 消息转发 | `/#/pages/chat-tools?mode=forward` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 转发演示，暂无真实转发调用 | [PNG](evidence/hd-gallery/screen-22.png) |
| 23 | 单聊设置 | `/#/pages/chat-tools?mode=settings` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 单聊置顶／免打扰等现有演示设置 | [PNG](evidence/hd-gallery/screen-23.png) |
| 24 | 聊天文件与媒体 | `/#/pages/chat-tools?mode=media` | [chat-tools.vue](../original/apps/globalchat_uniapp/src/pages/chat-tools.vue) | 聊天文件与媒体列表为演示，真实附件走 M | [PNG](evidence/hd-gallery/screen-24.png) |
| 25 | 群聊会话 | `/#/pages/chat-single?group=product` | [群聊基线会话](../original/apps/globalchat_uniapp/src/pages/chat-single.vue)（准备后为 `chat-single-baseline.vue`） | 群历史和发送，G、M；实际使用服务端 group_id | [PNG](evidence/hd-gallery/screen-25.png) |
| 26 | 我的群组 | `/#/pages/chat-groups?mode=list` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 真实群列表与相关入口，G | [PNG](evidence/hd-gallery/screen-26.png) |
| 27 | 群资料 | `/#/pages/chat-groups?mode=settings` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 群资料入口；部分选项演示，成员和邀请按 G | [PNG](evidence/hd-gallery/screen-27.png) |
| 28 | 群成员 | `/#/pages/chat-groups?mode=members` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 真实成员列表，G；角色由服务端返回 | [PNG](evidence/hd-gallery/screen-28.png) |
| 29 | 创建群聊 | `/#/pages/chat-groups?mode=create` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 创建群聊，G；服务端创建请求只提交 name | [PNG](evidence/hd-gallery/screen-29.png) |
| 30 | 群公告 | `/#/pages/chat-groups?mode=notice` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 公告编辑界面；当前 UI 无已核实的群公告写入调用 | [PNG](evidence/hd-gallery/screen-30.png) |
| 31 | 邀请加入群聊 | `/#/pages/chat-groups?mode=invite` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 发送真实群邀请，G | [PNG](evidence/hd-gallery/screen-31.png) |
| 32 | 群治理设置 | `/#/pages/chat-groups?mode=manage` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 治理开关为演示；不要把本地开关视为权限 | [PNG](evidence/hd-gallery/screen-32.png) |
| 33 | 通讯录主页 | `/#/pages/chat-contacts?mode=list` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 好友列表和申请入口，F | [PNG](evidence/hd-gallery/screen-33.png) |
| 34 | 新的朋友 | `/#/pages/chat-contacts?mode=requests` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 查询与同意／拒绝好友申请，F | [PNG](evidence/hd-gallery/screen-34.png) |
| 35 | 添加好友 | `/#/pages/chat-contacts?mode=add` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 输入准确账号 ID 后进入申请；无全局用户搜索 | [PNG](evidence/hd-gallery/screen-35.png) |
| 36 | 好友名片 | `/#/pages/chat-contacts?mode=profile` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 联系人名片；发消息、通话分别走 C、V；无已核实的公开资料查询 | [PNG](evidence/hd-gallery/screen-36.png) |
| 37 | 好友申请 | `/#/pages/chat-contacts?mode=application` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 发送好友申请，F | [PNG](evidence/hd-gallery/screen-37.png) |
| 38 | 好友资料设置 | `/#/pages/chat-contacts?mode=settings` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 备注、标签、免打扰与星标为本地／演示状态 | [PNG](evidence/hd-gallery/screen-38.png) |
| 39 | 黑名单 | `/#/pages/chat-contacts?mode=blocked` | [chat-contacts.vue](../original/apps/globalchat_uniapp/src/pages/chat-contacts.vue) | 本地黑名单演示，暂无 API | [PNG](evidence/hd-gallery/screen-39.png) |
| 40 | 朋友圈 | `/#/pages/moments` | [moments.vue](../original/apps/globalchat_uniapp/src/pages/moments.vue) | 朋友圈列表、发布、赞、评论、删除，T、M | [PNG](evidence/hd-gallery/screen-40.png) |
| 41 | 扫一扫 | `/#/pages/app-sections?screen=41` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 相机与相册入口；扫码语义按现有能力，暂无二维码账号解析接口 | [PNG](evidence/hd-gallery/screen-41.png) |
| 42 | 我的二维码 | `/#/pages/app-sections?screen=42` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 二维码示意，暂无签发与解析 API | [PNG](evidence/hd-gallery/screen-42.png) |
| 43 | 收藏 | `/#/pages/app-sections?screen=43` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：收藏列表及取消收藏，旧版 favorites API；私聊可新增收藏，待 CI | [PNG](evidence/hd-gallery/screen-43.png) |
| 44 | 文件中心 | `/#/pages/app-sections?screen=44` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 文件列表演示；真实附件下载见 M | [PNG](evidence/hd-gallery/screen-44.png) |
| 45 | 通话记录 | `/#/pages/app-sections?screen=45` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：近期通话历史 GET /calls?history=1、筛选、详情，待部署验收 | [PNG](evidence/hd-gallery/screen-45.png) |
| 46 | 语音呼叫中 | `/#/pages/app-sections?screen=46` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 基线演示；真实语音呼出走 `call-live?role=out&media=voice&peer={username}`，V | [PNG](evidence/hd-gallery/screen-46.png) |
| 47 | 语音来电 | `/#/pages/app-sections?screen=47` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 基线演示；真实来电走 `call-live?role=in&id={callId}`，V | [PNG](evidence/hd-gallery/screen-47.png) |
| 48 | 语音通话中 | `/#/pages/app-sections?screen=48` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 基线演示；真实语音在同一个 `call-live` 的 active 状态，V | [PNG](evidence/hd-gallery/screen-48.png) |
| 49 | 视频呼叫中 | `/#/pages/app-sections?screen=49` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 基线演示；真实视频呼出走 `call-live?role=out&media=video&peer={username}`，V | [PNG](evidence/hd-gallery/screen-49.png) |
| 50 | 视频通话中 | `/#/pages/app-sections?screen=50` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 基线演示；真实视频在同一个 `call-live` 的 active 状态，V | [PNG](evidence/hd-gallery/screen-50.png) |
| 51 | 多人通话 | `/#/pages/app-sections?screen=51` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 多人通话演示，当前 V 为一对一能力 | [PNG](evidence/hd-gallery/screen-51.png) |
| 52 | 通话详情 | `/#/pages/app-sections?screen=52` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：按通话 ID 查询详情，时间及状态以服务端返回为准 | [PNG](evidence/hd-gallery/screen-52.png) |
| 53 | 我的主页 | `/#/pages/app-sections?screen=53` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 读取我的资料，P；退出登录 A | [PNG](evidence/hd-gallery/screen-53.png) |
| 54 | 编辑个人资料 | `/#/pages/app-sections?screen=54` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实资料读取／保存与头像上传，P、M | [PNG](evidence/hd-gallery/screen-54.png) |
| 55 | 我的个人名片 | `/#/pages/app-sections?screen=55` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 个人名片与二维码示意，暂无二维码签发 API | [PNG](evidence/hd-gallery/screen-55.png) |
| 56 | 账号安全 | `/#/pages/app-sections?screen=56` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：修改密码、设备管理入口；MFA/注销未接入 | [PNG](evidence/hd-gallery/screen-56.png) |
| 57 | 登录设备 | `/#/pages/app-sections?screen=57` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：设备列表、撤销单设备及其他设备；待验收 | [PNG](evidence/hd-gallery/screen-57.png) |
| 58 | 设置主页 | `/#/pages/app-sections?screen=58` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 设置入口导航，本地；如已登录，退出走 A | [PNG](evidence/hd-gallery/screen-58.png) |
| 59 | 通知设置 | `/#/pages/app-sections?screen=59` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：好友申请/群邀请通知偏好，待验收；其他选项未接入 | [PNG](evidence/hd-gallery/screen-59.png) |
| 60 | 隐私设置 | `/#/pages/app-sections?screen=60` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：允许好友申请偏好，待验收；其他选项未接入 | [PNG](evidence/hd-gallery/screen-60.png) |
| 61 | 外观与主题 | `/#/pages/app-sections?screen=61` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 外观／主题，本地设置 | [PNG](evidence/hd-gallery/screen-61.png) |
| 62 | 语言选择 | `/#/pages/app-sections?screen=62` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 语言选择，本地；已翻译范围以客户端为准 | [PNG](evidence/hd-gallery/screen-62.png) |
| 63 | 存储空间 | `/#/pages/app-sections?screen=63` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 缓存容量与清理演示，不代表真实磁盘统计 | [PNG](evidence/hd-gallery/screen-63.png) |
| 64 | 关于 GlobalChat | `/#/pages/app-sections?screen=64` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 关于与协议导航，本地 | [PNG](evidence/hd-gallery/screen-64.png) |
| 65 | 通知中心 | `/#/pages/app-sections?screen=65` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 通知列表演示，暂无聚合通知调用 | [PNG](evidence/hd-gallery/screen-65.png) |
| 66 | 系统公告详情 | `/#/pages/app-sections?screen=66` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 公告详情演示，暂无公告读取调用 | [PNG](evidence/hd-gallery/screen-66.png) |
| 67 | 待处理申请 | `/#/pages/app-sections?screen=67` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 真实模式：好友申请、入群申请及群邀请数量和处理入口，待验收 | [PNG](evidence/hd-gallery/screen-67.png) |
| 68 | 举报与客服 | `/#/pages/app-sections?screen=68` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 反馈表单演示，暂无提交后端调用 | [PNG](evidence/hd-gallery/screen-68.png) |
| 69 | 离线与网络异常 | `/#/pages/app-sections?screen=69` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 网络异常说明与重试入口，无独立 API | [PNG](evidence/hd-gallery/screen-69.png) |
| 70 | 重新连接中 | `/#/pages/app-sections?screen=70` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 重新连接状态，无独立 API | [PNG](evidence/hd-gallery/screen-70.png) |
| 71 | 空聊天列表 | `/#/pages/app-sections?screen=71` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 空聊天列表提示，会话查询见 C | [PNG](evidence/hd-gallery/screen-71.png) |
| 72 | 相机权限申请 | `/#/pages/app-sections?screen=72` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 系统相机权限，无后端接口 | [PNG](evidence/hd-gallery/screen-72.png) |
| 73 | 麦克风权限申请 | `/#/pages/app-sections?screen=73` | [app-sections.vue](../original/apps/globalchat_uniapp/src/pages/app-sections.vue) | 系统麦克风权限，无后端接口 | [PNG](evidence/hd-gallery/screen-73.png) |
| 74 | 申请加入群聊 | `/#/pages/chat-groups?mode=join` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 按服务端群 ID 申请加入并查询状态，G | [PNG](evidence/hd-gallery/screen-74.png) |
| 75 | 入群申请审核 | `/#/pages/chat-groups?mode=approvals` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 群主查看与审核入群申请，G | [PNG](evidence/hd-gallery/screen-75.png) |
| 76 | 收到的群邀请 | `/#/pages/chat-groups?mode=invitations` | [chat-groups.vue](../original/apps/globalchat_uniapp/src/pages/chat-groups.vue) | 查询、接受或拒绝群邀请，G | [PNG](evidence/hd-gallery/screen-76.png) |

## 非截图入口

- 真实音视频通话组件在 [call-live.vue](../original/apps/globalchat_uniapp/src/pages/call-live.vue)，由单聊按钮和来电监听进入。演示通话页 46–50 不能替代真机联调。
- 群聊由 `chat-single?group={group_id}` 进入，应用内部转发到生成的 `chat-single-baseline`。演示群 `product` 不能作为实际后端群 ID。
- 页面查询参数使用真实账号或服务端资源 ID，不能用截图编号、显示昵称或演示 ID 代替。
