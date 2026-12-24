# iOS 27 / Liquid Glass 界面规范

界面依据 Apple 官方 iOS 27 UI Kit、Human Interface Guidelines 的 Materials、Color 和 Tab bars 页面设计。

## 使用原则

- Liquid Glass 只用于悬浮工具栏和底部标签栏，保持内容层清晰。
- 题目、报告、题库和表单采用标准实色内容表面。
- 主操作只使用一个强调色，其他控件保持中性。
- iPhone 使用底部浮动标签栏，五个标签均保留图标和文字。
- 触控目标不小于 36px 紧凑按钮和 42px 主按钮，移动输入字号不低于 16px。
- 支持系统深浅色、手动切换、增加对比度、减少透明度、减少动态效果和安全区。
- 玻璃只承担导航和主要控制，不把玻璃效果铺满内容卡片。

## 验证尺寸

- 桌面：1624 × 976。
- iPhone：390 × 844。
- 运行时检查不得出现横向页面滚动。
- 报告表格在自己的容器内横向滚动，不撑宽整个页面。

## 应用图标

- 主图形：蓝青渐变圆角方形、白色“豫”字、橙色批改对勾。
- 浏览器使用 SVG 与 32px PNG Favicon。
- iPhone/iPad 使用 180px Apple Touch Icon。
- 可安装网页使用 192px 与 512px Manifest 图标。
- 独立单文件会把 SVG、Favicon 和 Apple Touch Icon 转成内嵌数据，不依赖外部图片路径。
