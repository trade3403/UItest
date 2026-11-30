# GlobalChat 聊天工具与媒体

本批覆盖七个现有 uni-app 页面状态，沿用原页面、路由、图标组件、演示数据和交互处理。`prepare.sh` 只在 `design-v3/.app` 临时运行副本里覆盖模板标记与视觉样式；`original/` 基线和 API 保持原样。

| 屏幕 | 路由 | 设计原图 |
| --- | --- | --- |
| 消息搜索 | `/pages/chat-directory?mode=search` | [01-message-search.png](design-originals/01-message-search.png) |
| 单聊设置 | `/pages/chat-tools?mode=settings` | [02-chat-settings.png](design-originals/02-chat-settings.png) |
| 选择附件 | `/pages/chat-tools?mode=picker` | [03-attachment-picker.png](design-originals/03-attachment-picker.png) |
| 图片预览 | `/pages/chat-tools?mode=image` | [04-image-preview.png](design-originals/04-image-preview.png) |
| PDF 文件预览 | `/pages/chat-tools?mode=file` | [05-pdf-preview.png](design-originals/05-pdf-preview.png) |
| 消息转发 | `/pages/chat-tools?mode=forward` | [06-message-forward.png](design-originals/06-message-forward.png) |
| 聊天文件与媒体 | `/pages/chat-tools?mode=media` | [07-chat-media.png](design-originals/07-chat-media.png) |

七张 1170 × 2532 PNG 均由 `design-originals/*.svg` 静态设计稿渲染，不能代替运行截图。总览见 [overview.png](design-originals/overview.png)。

## 运行与验证

```sh
npm --prefix original/apps/globalchat_uniapp ci
bash design-v3/prepare.sh
npm --prefix design-v3/.app run typecheck
CI=true npm --prefix design-v3/.app run build:h5
npm --prefix design-v3/.app run dev:h5 -- --host 127.0.0.1 --port 4173
```

打开七屏链接使用表格中的路由。浏览器自动验证脚本为 `python design-v3/chat-tools/check-chat-tools.py`，GitHub Actions 会安装 Chromium、打开七个真实路由，在 320、375、390、414、768 CSS px 检查横向溢出，并验证搜索、附件预览、转发及设置到媒体/文件导航。390 × 844 CSS px、DPR 3 运行截图保存到 `design-v3/evidence/chat-tools/runtime/`，与设计原图分目录保存。

演示媒体列表和按钮 toast 仍使用原页面 mock 行为；需要真实账号、消息记录、上传服务或设备的状态仍需联调。本批不改后端、不触碰原始基线，也不部署。
