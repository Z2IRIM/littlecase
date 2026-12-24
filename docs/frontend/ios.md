# iPhone 应用和扩展

## 构建

- 使用 Mac 打开 [LittleCase.xcodeproj](../../ios/LittleCase.xcodeproj/project.pbxproj)。SwiftUI 应用目标为 iOS 17 及以上，面向 iPhone，使用系统框架。主应用内嵌分享扩展 LittleCaseShare 和主屏幕小组件 LittleCaseRecent。
- 工程、Info.plist 和权限文件由 [生成脚本](../../scripts/ios-project.py)维护。添加 Swift 文件或调整生成项时用 Python 3.11 或更新版本执行 `python3 scripts/ios-project.py` 并检查差异。重新生成会覆盖在 Xcode 中手工写入这些文件的设置。
- 模拟器构建使用下列命令。真机需为三个目标选择同一开发团队，使用自己可注册的 `LC_IDENTIFIER` 前缀。应用和两个扩展使用相同的钥匙串访问组，主应用另需启用推送能力，签名后的 aps-environment 必须与服务匹配。真实团队、证书和配置描述文件留在构建环境。

```sh
xcodebuild -project ios/LittleCase.xcodeproj -scheme LittleCase \
  -destination 'generic/platform=iOS Simulator' -configuration Debug \
  -derivedDataPath "$PWD/DerivedData" build
```

## 使用

1. 按[服务手册](../service/operations.md)准备系统信任的 HTTPS 地址和一次性配对码。手机须能直接访问该站点。首次连接在应用中输入地址、名称和码。
2. 顶部发送文件或文字。打开条目查看正文、表单和交付附件。文件下载完成后可预览受支持的类型，或从分享菜单存入“文件”。新消息不会自动覆盖剪贴板。通过筛选限定来源和类型，再按关键词或分类缩小范围。
3. 系统分享菜单选择 LittleCase，点击发送。分享扩展在明确提交后才开始传输。批量分享失败可从未完成项重试，取消不会删除已经成功的条目。
4. 打开设置可调整文件策略、管理设备、选择是否提醒。点击通知后始终用服务端最新数据加载条目。若系统拒绝通知、推送失败或手机离线，回前台后刷新核对。
5. 长按主屏幕添加小号或中号 LittleCase 小组件。点击最近条目直达应用，实际刷新时间由 [WidgetKit](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date) 决定。无连接时不生成新的私人内容快照，已显示的旧快照可能暂时保留。没有提供锁屏小组件。

## 源码边界

- [连接](../../ios/Shared/Device.swift)仅保存到设备钥匙串。[网络](../../ios/Shared/API.swift)只访问已配对 HTTPS 实例，禁止重定向，凭据失效时删除匹配的连接。共享访问组供主应用和两个扩展复用，不包含工具凭据。
- [收件箱状态](../../ios/App/Inbox.swift)在前台轮询版本，处理返回前台、分页、草稿与提交。[列表](../../ios/App/Home.swift)沿用四等分分类，[详情](../../ios/App/EntryDetail.swift)展示报告、图表、交互回执与文件。[设置](../../ios/App/Settings.swift)处理配对、策略和设备撤销。
- [分享扩展](../../ios/Share/ShareViewController.swift)处理系统提供的文本、网页和文件。[小组件](../../ios/Widget/RecentWidget.swift)使用最近条目生成时间线及按标识打开的链接。推送与跳转由[应用入口](../../ios/App/LittleCaseApp.swift)处理。
- [APNs 服务](../../server/push.mjs)按新增条目发送通用提醒，不发送报告、任务、文件名、正文或配对凭据。推送令牌在设备关闭提醒或撤销时清除。通知失败不影响条目发布。配置见[服务手册](../service/operations.md)。

开发验证与正式分发分开记录。模拟器构建不能证明真机签名、系统分享入口、锁屏推送、主屏幕刷新或商店分发可用，详见[验证记录](../planning/verification.md)。
