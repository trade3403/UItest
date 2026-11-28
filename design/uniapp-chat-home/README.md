# GlobalChat uni-app · 聊天主页设计资源（阶段 1）

> **交付状态：设计资源与可交互浏览器原型。尚未移植为 uni-app .vue 页面，也未进行 Android/iOS 真机验收。**

本目录旨在交给 Codex 进行 **uni-app（Vue 3 + TypeScript + SCSS）逐页还原**。根据用户要求：**先确认主页，满意后再设计全部其余页面**，本次不提前宣称全套页面已完成。

## 包含的内容

| 路径 | 内容 |
| --- | --- |
| `screens/chat-home-trio.svg` | 1672×941 像素的**自包含三机位 SVG 概览**（基于下列两种单屏 SVG 重绘，不是原图片像素复制） |
| `screens/chat-home-light.svg` | 390×844 CSS 像素，浅色聊天主页**可缩放矢量参考** |
| `screens/chat-home-dark.svg` | 390×844 CSS 像素，深色聊天主页**可缩放矢量参考** |
| `assets/icons.svg` | 搜索、消息、联系人、加号、群组、发现、扫描等原创 SVG symbols |
| `tokens.json` | 可机器读取的颜色、间距、字号、圆角、组件尺寸、安全区域、语言和测试目标 |
| `prototype/index.html` | 无依赖 HTML/CSS/JS 交互式聊天主页，适合浏览器打开验收 |
| `prototype/styles.css` | 页面与适配样式，含明暗主题 |
| `prototype/app.js` | 纯前端演示数据、筛选、主题/语言、导航演示；**不连接服务器** |
| `specs/home.md` | 页面结构、数据及各交互状态的详细验收说明 |
| `specs/codex-handoff.md` | 可以直接交给 Codex 的 uni-app 实施与截图对比步骤 |

## 视觉基准与平台边界

- 用户先前确认的是一张 **1672×941 的三机位演示图**（iOS 浅色、Android 浅色、深色）；它是**展示图，不是 1672px 宽的手机页面尺寸**。
- 此设计包额外提供真正可开发的 **390×844 单屏 SVG**、布局参数和浏览器原型。这些是**新绘制的结构化开发基准**，不是直接从原始演示图精确解构得到，因此和展示图的头像照片、系统状态栏与图标会有细节差异。
- **严格 1:1** 指在固定设备和视口、指定字体、语言、浅/深主题下，实际 uni-app 截图经审查与所选**单屏设计基准**一致；不可以仅凭“风格相似”签收，也不能把 Android 与 iOS 的系统字体/状态栏强制当作同一图片。
- 信息、群组、人物、红点计数、发送状态均为**演示数据**，不能冒充真实 Tuwunel/Matrix 同步或 E2EE 状态。
- 主页之后的全部页面（单聊、群聊、通讯录、发现、通话、我的、设置、搜索、登录等）**待用户确认主页后另行设计**。

## 打开原型

无需 npm，在 **`design/uniapp-chat-home/` 设计包根目录**启动静态 HTTP 服务（不要进入 `prototype/`，否则图标路径会失效）：

```bash
cd design/uniapp-chat-home
python -m http.server 8000
# 浏览器访问 http://localhost:8000/prototype/index.html
```

若直接打开本地 `file://`，个别浏览器会限制外部 SVG sprite 加载。

原型支持搜索过滤会话、明暗主题、中英界面、快捷入口和底部切换的**模拟交互**；不代表真实业务功能完成。

## 建议 Codex 开发顺序

1. 以 390×844 固定视口完成 uni-app H5 首页，并使用固定 mock fixtures。
2. 引入 token、SVG 图标和一致的设计字体；不要用 emoji 代替图标。
3. 实际截图，与 `screens/chat-home-light.svg` 和 `screens/chat-home-dark.svg` 的渲染结果分别对照；检查元素的 x/y/宽高、字号、行高、颜色、间距和裁剪。
4. 测试 320/375/390/414 CSS px 与设备安全区；分别验证 Android 和 iOS。
5. **未经截图对比，不宣称 1:1 完成**。验收前无须改动现有 GitHub Actions CI。

## 兼容性与安全

此设计包完全独立，未引入 npm 依赖、GitHub Actions workflow、支付、管理员 API 或客户端真实 IM 通信。
