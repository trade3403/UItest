# GlobalChat 单聊实验

源码是独立覆盖层。准备脚本复制参考 uni-app，再覆盖单聊页面和本地演示资源。原工程及 API 可作为对照。群聊保留原页面，仍可从原群聊入口打开。

```sh
npm --prefix original/apps/globalchat_uniapp ci
bash design-v3/prepare.sh
npm --prefix design-v3/.app run dev:h5 -- --host 0.0.0.0 --port 3000
```

在运行服务器所在环境打开 `http://127.0.0.1:3000/#/pages/chat-single?preview=1`。会话的演示图片、语音和 PDF 均从本地静态资源读取。打开原真实服务流程时，环境需要原项目指定的服务地址和账号。

```sh
npm --prefix design-v3/.app run typecheck
npm --prefix design-v3/.app run build:h5
```

构建输出在 `design-v3/.app/dist/build/h5`。截图使用 390 × 844 CSS px 和 DPR 3。

- [最终截图](evidence/globalchat-single.png)
- [组件规范](DESIGN.md)
- [视觉审查记录](evidence/REVIEW.md)

## 通话与好友改版

- [八屏设计总览、单图及可编辑稿](evidence/call-friends/README.md)
- [uni-app 通话与好友页面源码](call-friends/pages)
- 运行 `bash design-v3/prepare.sh` 将改版页面复制到实验工程 `design-v3/.app`，在该目录执行 `npm ci`、`npm run typecheck` 和 `npm run build:h5`。
- 设计稿共八屏。运行版复用原有通话和好友路由。通话画面来自真实媒体流，头像与联系人数据来自原有逻辑。好友运行版保留原有登录提示、联系人操作及选填字段，视觉呈现与静态稿有差异。
- 设计稿的五尺寸检查记录在 `evidence/call-friends/layout-check.json`。真实来电、摄像头和好友 API 仍需账号与设备联调。

## 聊天工具与媒体七屏

- [七屏接入与验证说明](chat-tools/README.md)
- [七屏静态设计总览](chat-tools/design-originals/overview.png)
- [uni-app 运行版截图与响应式检查记录](evidence/chat-tools/REVIEW.md)
- 七屏独立设计原图及 SVG 底稿位于 `chat-tools/design-originals/`；运行截图另存于 `evidence/chat-tools/runtime/`。
