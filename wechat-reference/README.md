# WeChat → UItest：GlobalChat 原 73 屏 uni-app + Rust API 交接

本目录是**只读参考快照**，用于新版 UI 做真实后端联调。不要把参考目录整体替换成 UItest 现有 UI 项目，也不要合并已有视觉演示假数据到真实消息流。

## 快速入口

- [后端 API 对接总手册](./BACKEND_API_HANDOFF.md) — **先读这里**。好友申请、入群、群邀请、群成员、群消息、图片语音、账号和通话信令的准确接口及参数。
- [完整 uni-app 原版源码](./apps/globalchat_uniapp/) — 包含 73 个页面/状态的原版代码、组件、依赖、脚本和图片资源。
- [前端现成 API client](./apps/globalchat_uniapp/src/services/social-client.ts) — loginAccount、sendFriendRequest、reviewFriendRequest、createLiveGroup、applyToGroup、reviewJoinRequest、inviteGroupMember、sendGroupMessage、uploadChatAttachment 等。
- [给 UI 团队的具体开发任务](./UI_INTEGRATION_TASKS.md) — 验收顺序、边界与禁止伪数据规则。

## 来源与完整性

- 原始仓库：trade3403/wechat。
- 原始分支：feat/globalchat-73-account-phase5-20261124。
- 固定源 SHA：9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e。
- 复制日期：2026-11-28。
- 校验：原版 apps/globalchat_uniapp/ **50 个文件 SHA 逐一一致（50/50）**，包括 PNG/WebP 二进制资源和 package-lock.json；没有改原版页面内容。
- 目标分支：integration/wechat-uniapp-api-handoff-20261128。
- 本次没有覆盖 UItest 的 main、original/、design-v3/ 和实验设计文件。

## 新 UI 应如何使用

1. 设计仍以 UItest 的 design-v3 等**新 UI 项目**为准。
2. 使用参考的 social-client.ts 类型和后端 API，写新版 UI 的适配层；先对接好友申请、加群审批和群聊。
3. 配置真实 HTTPS 测试网关 VITE_GLOBALCHAT_API_ORIGIN；必须由后端提供，**此仓库不提供可直接访问的公网 Rust 服务**。
4. 参照 [UI_INTEGRATION_TASKS.md](./UI_INTEGRATION_TASKS.md) 以 Alice/Bob 双账号做真实发送和重新登录测试。
5. 所有缺失接口明确列为后端待开发，绝不能把静态数组、mock response、浏览器本地存储误写成服务器功能已完成。

## 运行独立参考源码（本机）

~~~bash
cd wechat-reference/apps/globalchat_uniapp
npm ci
npm run typecheck
npm run dev:h5
~~~

**注意**：没有合法可用的 VITE_GLOBALCHAT_API_ORIGIN 时，原版本可显示设计内容，但真实账号、好友、群聊请求不能成功。构建通过也不代表原生 APK/IPA 或线上通信已验收。

## 暂缓事项

按项目当前安排，不在这里执行**长期数据库部署、备份定时任务、服务器上线**。该任务只交付 UI 参考代码、后端对接合同和任务说明。
