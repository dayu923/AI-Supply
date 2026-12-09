# DAYU.AI Design System

## 色彩和表面

沿用品牌蓝、蓝紫渐变、浅色背景和合作伙伴页面的金色强调。商城与后台共用 `packages/ui/src/theme.css` 中的语义颜色令牌。页面渐变和透明表面定义在 `apps/web/src/styles/global.css`。主按钮和高亮分类用现有深蓝底色承载白字，错误与成功状态同时提供文字反馈。

## 排版和布局

| 用途 | 令牌 |
| --- | --- |
| 首页主标题、页面标题、分区标题 | `--text-hero`、`--text-page-title`、`--text-section-title` |
| 卡片标题、正文、标签、辅助文字 | `--text-card-title`、`--text-body`、`--text-label`、`--text-caption` |
| 商城最大内容宽度与响应式边距 | `--content-width`、`--gutter` |
| 控件、卡片圆角 | `--radius-control`、`--radius-panel` |

商品网格随宽度切换为五、三、二、一列。移动端的后台宽表格使用容器内横向滚动。金额沿用等宽数字，以便比较价格、余额和合计。

## 组件与反馈

复用 `surface-card`、`button-primary`、`secondary-button`、`service-input` 和 `service-tabs`，让卡片、主要操作、次要操作、表单和选项切换有一致的样式。主要控件使用 44 像素的最小高度。过渡使用约 180 毫秒的时长，键盘焦点保留轮廓，并响应系统减少动态效果的偏好。

### 按钮尺寸

常规操作按钮使用 44 像素的最小高度、16 像素的水平内边距和跑道圆外形。主次操作靠填充色和边框区分。首页、合作页和确认弹窗等成组操作使用 `button-pair`，组内按钮等宽等高，长文案可换行。后台表格的行内操作使用 36 像素的紧凑尺寸。
