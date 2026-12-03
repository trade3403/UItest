# GlobalChat · 森林绿 UI 改版研发入口（2026-12-03）

> 新窗口/Codex 接手时先读本节。当前仅在独立分支研发，禁止直接修改 main 或旧真机测试分支。

## 当前唯一设计方向

以用户确认的三星真机「好友申请」页面为视觉母版，保留其原有布局及行为。最新版六屏概念图（消息首页、通讯录、添加好友、新的朋友、好友名片、好友申请）作为第一批视觉方向；图中的演示资料、额外入口、图标和比例不能替代真实产品功能及精确布局规范。原设计文件名 `a_clean_composite_image_of_six_smartphone_screens.png`（1536×1024），真机参考照片文件名 `image-1796288166291.jpg`。两张原图已永久备份至用户 ChatGPT 文件库 `/GlobalChat/forest-20261203/`，跨窗口可按路径或文件名检索。原图尚未上传 Git（当前 GitHub 接口无法直接接收文件库或容器文件引用），待归档到 `design-v3/reference/forest-20261203/`，不可误称已入库。

| 原图文件库路径（相对上述目录） | SHA-256 |
| --- | --- |
| forest-six-screen-design.png | `01ffa944f097f53839c91f954fc4add0ee82849a5a2fb0b7b3991b3851b512fc` |
| friend-application-reference.webp | `f9ba80c871bec4375789bbb23afcb6fcfa751136133b52264935582465a9aa50` |

新窗口优先检索上述文件库备份，勿重新生成或以旧的四导航概念图替代。

- 品牌主色 #275B4D，背景 #F4F4EE，白色卡片 #FFFFFF，主文字 #20352F，辅助文字 #586A61；这些为现有源码色值，真机照片不是精确取色来源。
- 标准宽度 390 CSS px；标题约18–20px，列表标题16px，正文14px，辅助文字12–13px，卡片圆角约12px，边距约16px，按钮最小触控高度44px。具体比例以母版真实运行效果校准，避免机械缩放和粗重字体。
- 底部主导航必须为五项：消息、通讯录、发现、通话、我。主页面共用导航组件；添加好友、新的朋友、好友名片、好友申请等子页采用返回式导航。概念图若出现错误导航、虚构资料或未实现入口，按真实产品功能及本规范修正。
- 一套 uni-app 源码响应式适配 320/360/375/390/414 CSS px，适配安全区和键盘。76个页面/状态各一份设计基准，最终自动生成380张 H5 截图；不是绘制五套界面，也不是380个独立页面。
- 保留启动、注册、登录及真实 Rust 后端业务。不得用演示数据冒充真实功能，不得仅追加颜色 CSS 就宣称完成设计。
- 先修改消息首页08、通讯录33、新的朋友34、添加好友35、好友名片36；好友申请37作为回归对照。随后单聊/群聊、群管理、个人设置、通话等。历史76页结构见下方高清图库。

## 当前分支与验收

| 项目 | 入口 |
| --- | --- |
| UI 源码 | [feat/native-ui-responsive](https://github.com/trade3403/UItest/tree/feat/native-ui-responsive) |
| 真机 CI | [test/android-ui-responsive](https://github.com/trade3403/wechat/tree/test/android-ui-responsive) |
| UI 回退基准 | da18eb4e117607deddce6d0bc68d14b245529fcb |
| 真机回退基准 | d0d40f5e5135761e5b1ca4b3dae5d03711dc708c |
| 最近已验证的 CI | [47069761289](https://github.com/trade3403/wechat/actions/runs/47069761289)（编译和截图成功，视觉未验收） |
| 最近 UI 样式提交 | 8cc45dfda4fae14b8bb8d7fd302d7050af9fce36 |

下一步：按上述方向真正重构第一批页面布局与公共组件，使用已缓存的 Android 编译环境及真实后端，生成五尺寸 H5 截图和三星真机截图。必须打开实际截图，逐页检查字体、颜色、布局、溢出、触控区域、五导航和安全区；CI 成功不等于视觉合格。记录实际 Commit、Run ID、截图产物和缺陷。未通过则修复再测试，不重复提交正在运行的任务。当前尚未完成新版概念图对应的源码还原、五尺寸验证及视觉验收。

---

# GlobalChat · 新版前端与后端对接

这是 `integration/globalchat-backend-ready` 对接分支。页面统一通过 uni-app H5 构建，公开 CI 使用演示数据。

| 要找什么 | 从这里进入 |
| --- | --- |
| 联调到哪一步、哪些通过 | [后端联调进度表](design-v3/BACKEND-PROGRESS.md) |
| 后端还需补哪些方法、URL、参数和返回值 | [待补接口契约清单](design-v3/BACKEND-API-GAPS.md) |
| 怎么配置测试 API、启动工程、验证流程 | [后端对接手册](design-v3/BACKEND-HANDOFF.md) |
| 每个页面的路由、源码、接口、截图 | [76 个页面与状态对照](design-v3/BACKEND-PAGE-MAP.md) |
| 下载高清原图、查截图对应提交 | [高清 H5 截图库](design-v3/evidence/hd-gallery/README.md) |
| 了解设计与验收流程 | [OpenDesign 工作准则](design-v3/DESIGN-WORKFLOW.md) |

首次联调从 `/#/pages/account-access?screen=3` 登录。先按手册设置 `VITE_GLOBALCHAT_API_ORIGIN`，再用两个测试账号验证好友、消息、群聊和通话。图和路由检查使用演示数据，实际接口与设备行为需在测试环境验证。

---

# UItest — OpenDesign Lab

Independent UI design and visual verification sandbox.

## Setup checklist

- Set this repository to Private before connecting a persistent self-hosted runner.
- Register a dedicated, isolated Linux runner for this repository (label: `ui-design`). Do not mount production repositories, credentials or Docker sockets into the design runtime unnecessarily.
- Verify Docker, available RAM/disk, and runner availability.
- Deploy OpenDesign with the [official Docker guide](https://github.com/nexu-io/open-design/blob/main/docs/deployment/docker.md), pin a reviewed version, bind the service to localhost and enable API authentication.
- Configure an authorized model provider or agent; store secrets outside Git. Do not print secrets in logs.
- Add a trusted task workflow after isolation is verified. Do not run workflows from untrusted PRs or arbitrary issue authors.

## First design task (planned)

Build a high-fidelity, interactive Chinese-language AI software development dashboard with project navigation, Git status, runner status, agent tasks, test evidence, and visual review. Use synthetic data only. Output runnable frontend source, a screenshot at 1440×900, and generation/validation logs.

## Status

Repository initialized. OpenDesign deployment, runner registration, model authorization, and generation are not verified yet.
