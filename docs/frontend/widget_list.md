# 前端组件清单

列表缩略图沿用现有的图片组件。iPhone 的[预览队列与并行发送](../../ios/App/TransferQueue.swift)和 Windows 的[传输队列](../../desktop/transfer-stream.mjs)分别管理自动请求。详见[缩略图及原件边界](../planning/streaming-thumbnails.md)。

两端的[传输速率](./inbox-preview.md#传输速率与本地缓存)只用于已配对收件箱。iPhone [标题按钮及菜单](../../ios/App/Home.swift)复用 RoomPress，和设置、下载状态共用[速率视图](../../ios/App/RateMeter.swift)及[按连接分开的文件计数器](../../ios/Shared/FileTraffic.swift)。[加密磁盘缓存](../../ios/App/InboxDisk.swift)由主应用 InboxCache 持有。

Windows [速率表及详情](../../web/src/windows/RateMeter.tsx)复用 RoomDialog 和图标清单。[进度采样](../../desktop/transfer-meter.mjs)在本机 Node.js 进程进行，渲染端只读快照。[文件流](../../desktop/transfer-stream.mjs)及[磁盘缓存](../../desktop/inbox-cache.mjs)只通过现有授权请求路径处理字节。

iPhone 的 [Home](../../ios/App/Home.swift) 负责标题菜单、三页状态保留、设备头像、附件标识与颜色。[Box 时间流](../../ios/App/Room.swift)与[输入栏](../../ios/App/RoomComposer.swift)处理会话，[历史](../../ios/App/History.swift)处理分类查询，二者共用[附件预览](../../ios/App/FilePreview.swift)和[详情选文](../../ios/App/SelectedText.swift)。[设置](../../ios/App/Settings.swift)和[设备配对](../../ios/App/DeviceSettings.swift)沿用原有权限。这些视图仅在 iPhone 业务中使用。

iPhone 设置里的「检查更新」和「关于 LittleCase」共用[更新面板](../../ios/App/UpdatePanel.swift)。前者点击即请求清单。面板读取[更新状态](../../ios/App/AppUpdates.swift)和[版本及校验逻辑](../../ios/App/UpdateRelease.swift)，复用原件下载的无重定向传输、临时文件释放、系统分享和存储选择器。更新包不计入已下载的聊天附件。

Windows [设置中的检查更新行](../../web/src/windows/Preferences.tsx)从 [WindowsRoom](../../web/src/windows/WindowsRoom.tsx) 打开原有[关于 LittleCase](../../web/src/windows/UpdatePanel.tsx)面板，复用 RoomDialog 和 Icon。手动检查仅由点击触发，避免面板重绘时再次查询。[后台更新状态](../../desktop/updates.mjs)负责设备隔离与下载，[清单校验](../../desktop/update-release.mjs)和[已安装的解包助手](../../desktop/install-update.cs)控制升级。页面只发固定动作，不接触下载地址、令牌和安装路径。

[本机头像](../../ios/App/AvatarSheet.swift)与 DeviceAvatar 共用本地动物资源。Box 和历史按[本机照片批次](../../ios/App/PhotoBatches.swift)展示条目，[缩略图和照片堆](../../ios/App/PictureSample.swift)负责限高与实际图像裁圆角，[全屏看图](../../ios/App/PhotoGallery.swift)负责页码、翻页和下拉关闭。三处共用[当前连接的缓存](../../ios/App/InboxCache.swift)。

[文件类型分派](../../ios/App/FileContent.swift)按实际下载结果选择[图片和动图](../../ios/App/PictureReader.swift)、[PDF](../../ios/App/PDFReader.swift)、[媒体](../../ios/App/MediaReader.swift)、[选文阅读](../../ios/App/SelectedText.swift)或系统 Quick Look。[原件下载](../../ios/App/FileDownload.swift)共用授权、进度、重试、临时文件生命周期和系统导出结果，直接下载与打开预览保持独立点击区域。

桌面端的[首次使用与恢复](../../web/src/Start.tsx)、[插图](../../web/src/SetupArt.tsx)、[连接已有收件箱](../../web/src/ConnectDesktop.tsx)和[向导样式](../../web/src/setup.css)专用于初始化流程。设备配对与设置沿用 [Connection](../../web/src/Connection.tsx)，管理端在独立的本地视图中复用原有六个栏目。

Windows [WebView2 宿主](../../desktop/webview/Program.cs)通过[文档桥接](../../desktop/webview/bridge.js)向两个独立页面提供对应操作。托盘与普通窗口切换由[窗口控制](../../desktop/webview/Panel.cs)负责，收发和管理继续复用[现有部署逻辑](../../desktop/setup.mjs)与[传输接口](../../desktop/transport.mjs)。

[面板快捷键](./desktop.md#面板快捷键)复用 [Windows 偏好设置](../../web/src/windows/Preferences.tsx)的开关样式。仅收件箱桥接可查询或设置开关，固定组合和注册生命周期由[本机宿主](../../desktop/webview/PanelHotkey.cs)管理。

Windows [托盘收件箱](../../web/src/windows/WindowsRoom.tsx)仅在 Windows 桥接可用且完成配对时挂载。[Box 与历史](../../web/src/windows/Feed.tsx)复用 [Timeline](../../web/src/Timeline.tsx) 的查询与分页，[输入栏](../../web/src/windows/Composer.tsx)复用 [Transfers](../../web/src/Transfers.tsx) 的上传队列。[文件和文本详情](../../web/src/windows/Reader.tsx)、[图片阅读器](../../web/src/windows/Picture.tsx)共用[面板操作](../../web/src/windows/RoomActions.tsx)，Agent 继续使用 [Detail](../../web/src/Detail.tsx) 的图表、附件和表单。[本机偏好](../../web/src/windows/Preferences.tsx)与 iPhone 共用 [18 款动物头像及应用标志](../../ios/App/Assets.xcassets)。添加头像时同步维护 Swift 枚举、Windows 选项和[宿主偏好白名单](../../desktop/webview/Native.cs)，保留旧键。

收件箱与[私有管理页](../service/console.md)沿用已确认的交互预览。[收件箱入口](../../web/src/main.tsx)及[收件箱样式](../../web/src/inbox.css)与独立的[管理入口](../../control/ui/index.js)和[管理样式](../../control/ui/console.css)分开。二者共享[配对二维码绘制逻辑](../../web/src/pairingQR.ts)，仅用于展示当前窗口签发的一次性码。设备授权、文件规则确认、扫码视图均为业务专用，未引入通用组件。

[桌面应用](./desktop.md)复用 Web 业务视图，使用本地桥接提供保存、复制和通知。[iPhone 应用](./ios.md)使用 SwiftUI 系统控件，列表、详情与扩展均为业务视图。施工前查阅[前端设计与交互规范](./inbox-preview.md)和[产品规则](../product/LittleCase-需求与交互方案.md#3-已确认的界面与交互)。新增通用组件需先确认，再登记用途、源码入口和使用约束。
