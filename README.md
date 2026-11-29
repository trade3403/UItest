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
