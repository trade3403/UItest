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
