# 登录与注册布局规范

改版依据 OpenDesign 的 `redesign-existing-projects`，实际页面复核依据 `impeccable-design-polish`。以下规格参考两项技能所用的字号、排版层级、响应式、无障碍和表单状态规则。

- 共用顺序为导航与品牌、静态地球和连线动效、页面标题、字段、主按钮、次要入口。两页标题和首个字段在相同视口的纵坐标一致。
- 表单最大宽 320 CSS px。窄屏先留左右各 20 px，360 px 起保留 24 px。标题、字段和主按钮沿同一左边线。
- 中文标题 24/34 px、字段标签 14/20 px、输入文字 16/24 px、辅助说明 12/18 px。中文不用负字距。标题承担主要文字层级，主按钮为唯一实心强调控件。
- 输入和主按钮高 48 px，密码切换与次要入口的触控区至少 44 px。输入聚焦有明显描边，提交反馈沿用表单内提示。
- 在 320、375、390、414 和 768 CSS px 检查表单宽度、标题起点、字号行高、按钮可见性及横向溢出。像素密度单独记录，用于截图清晰度检查。

参考 OpenDesign 仓库中的 `craft/typography.md`、`craft/typography-hierarchy.md`、`craft/accessibility-baseline.md`、`craft/form-validation.md`、`craft/state-coverage.md` 和 `plugins/community/hallmark/references/responsive.md`。其中加载状态一节的 Skeleton 指占位组件，页面布局以本文件的规格为准。
