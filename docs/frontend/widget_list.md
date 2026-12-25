# 前端组件清单

桌面端的[首次使用与恢复](../../web/src/Start.tsx)、[插图](../../web/src/SetupArt.tsx)、[连接已有收件箱](../../web/src/ConnectDesktop.tsx)和[向导样式](../../web/src/setup.css)专用于初始化流程。设备配对与设置沿用 [Connection](../../web/src/Connection.tsx)，管理端在独立的本地视图中复用原有六个栏目。

收件箱与[私有管理页](../service/console.md)沿用已确认的交互预览。[收件箱入口](../../web/src/main.tsx)及[收件箱样式](../../web/src/inbox.css)与独立的[管理入口](../../control/ui/index.js)和[管理样式](../../control/ui/console.css)分开。二者共享[配对二维码绘制逻辑](../../web/src/pairingQR.ts)，仅用于展示当前窗口签发的一次性码。设备授权、备份确认、扫码视图均为业务专用，未引入通用组件。

[桌面应用](./desktop.md)复用 Web 业务视图，使用本地桥接提供保存、复制和通知。[iPhone 应用](./ios.md)使用 SwiftUI 系统控件，列表、详情与扩展均为业务视图。施工前查阅[前端设计与交互规范](./inbox-preview.md)和[产品规则](../product/LittleCase-需求与交互方案.md#3-已确认的界面与交互)。新增通用组件需先确认，再登记用途、源码入口和使用约束。
