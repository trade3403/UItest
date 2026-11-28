# GlobalChat · 新版界面与高清截图

- [高清 H5 截图库](design-v3/evidence/hd-gallery/README.md) · 按界面编号查看 PNG 原图和对应源码提交。
- [设计与编译说明](design-v3/README.md) · uni-app 源码覆盖层和 H5 编译入口。
- [原始 73 状态清单](original/apps/globalchat_uniapp/scripts/record-integration-73-e2e.mjs) · 截图库另收录三个群管理状态。

截图来自各批源码的实际 H5 构建。手机逻辑尺寸为 390 × 844，PNG 原图为 1170 × 2532。部分通话和账户状态使用演示数据。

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
