# Codex 实施任务（复制到 Codex 的项目任务即可）

**仓库：** `chengzi1994999/wechat`
**设计分支：** `design/uniapp-chat-home-20261123`
**设计目录：** `design/uniapp-chat-home/`

任务：将本目录 Chat Home 设计资源逐项实现为 **uni-app + Vue 3 + TypeScript + SCSS** 的可运行手机聊天主页，支持 Android/iOS/H5、中英文、浅色/深色。**用户当前只确认先看主页，不要擅自开发全套页面。**

硬性规则：
1. 先阅读 `tokens.json`、`specs/home.md`、两个单屏 SVG 以及 `prototype` 源码。
2. 以固定 `390x844` CSS 像素目标视口建立 UI；适配 320/375/414px 和 safe-area，不强制固定所有设备坐标。
3. 原生系统状态栏、iOS Home Indicator 以平台安全区适配，不重复在 App 中绘制系统内容。
4. 使用项目 SVG 图标，禁止以 emoji 或随机库图标替代。
5. 搜索、主题、语言、导航及交互都可在 mock 层试用；显著标明 mock，不连接 Tuwunel/Matrix 服务。
6. 每完成视图先执行编译，并在浏览器中真正运行、截图，确认 UI 与 SVG 参考 **逐区域一致**；再做 Android/iOS 模拟器或真机测试。不得在没有截图的情况下声称 1:1。
7. 测试并报告布局边界、卡片尺寸、字体行高、颜色、明暗主题、中文版与英文版以及设备安全区。
8. 不增加现有 GitHub Actions CI 工作流；独立分支提交，PR 初始保持 Draft。
9. 如新设计与最初 1672x941 三机位宣传图有差异，应报告差异并等待用户确认优先级，不可隐藏。

验收输出：实际 H5 与手机截图、构建日志、差异说明、源码链接、Mock/真实功能边界，以及完整页面缺口列表。
