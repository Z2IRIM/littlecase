# iPhone 应用和扩展

## 扫码添加

0.2.0 的[连接和设置页](../../ios/App/Settings.swift)支持「扫码添加」及手动连接。在管理页或已授权设备生成邀请，然后在待接入的 iPhone 内扫码，核对显示的 HTTPS 地址和设备名称后点击「连接」。系统相机没有专属跳转链接。拒绝相机权限或无法识别时仍可手填。

[扫码与发码](../../ios/App/PairingCamera.swift)使用 [AVFoundation 元数据输出](https://developer.apple.com/documentation/avfoundation/avcapturemetadataoutput)只读取二维码，内存中解析配对格式，Core Image 本地绘制。相机说明和相机访问仅在主应用中使用。扫码不会直接发起请求，修改扫码所得地址会清空对应配对码。邀请失效或被兑换后收起，网络中断时仍按到期时间隐藏。旧版 IPA 没有扫码功能。[本次验证范围](../planning/console-release.md)单独记录。

## 构建

- 使用 Mac 打开 [LittleCase.xcodeproj](../../ios/LittleCase.xcodeproj/project.pbxproj)。SwiftUI 应用目标为 iOS 17 及以上，面向 iPhone，使用系统框架。主应用内嵌分享扩展 LittleCaseShare 和主屏幕小组件 LittleCaseRecent。
- 工程、Info.plist 和权限文件由 [生成脚本](../../scripts/ios-project.py)维护。添加 Swift 文件或调整生成项时用 Python 3.11 或更新版本执行 `python3 scripts/ios-project.py` 并检查差异。重新生成会覆盖在 Xcode 中手工写入这些文件的设置。
- 主应用编译 [AppIcon 资源目录](../../ios/App/Assets.xcassets/AppIcon.appiconset/Contents.json)，系统分享菜单也依赖该标识。图标沿用 [Web 的 Brand 图形](../../web/src/marks.tsx)，使用浅色主题的蓝底和白色收件箱。更新标识时同步维护 1024 × 1024 的不透明 PNG，尺寸变体由 [Xcode 资源目录](https://developer.apple.com/documentation/xcode/configuring-your-app-icon)生成。
- 模拟器构建使用下列命令。真机需为三个目标选择同一开发团队，使用自己可注册的 `LC_IDENTIFIER` 前缀。应用和两个扩展使用相同的钥匙串访问组，主应用另需启用推送能力，签名后的 aps-environment 必须与服务匹配。真实团队、证书和配置描述文件留在构建环境。

```sh
xcodebuild -project ios/LittleCase.xcodeproj -scheme LittleCase \
  -destination 'generic/platform=iOS Simulator' -configuration Debug \
  -derivedDataPath "$PWD/DerivedData" build
```

### 安装现成的模拟器包

本地交付的 `LittleCase-0.1.0-ios-simulator.zip` 是 Release 模式的模拟器应用，包含 arm64 和 x86_64。它不适用于 iPhone 真机。在 Mac 上核对压缩包的 SHA-256，在空目录解压。用 Xcode 启动一个独立的测试模拟器。以下命令适用于只有一台模拟器正在运行时，若同时运行多台，将 `booted` 改为目标模拟器的标识。

```sh
ditto -xk LittleCase-0.1.0-ios-simulator.zip .
codesign --verify --deep --strict LittleCase.app
xcrun simctl install booted LittleCase.app
xcrun simctl launch booted org.littlecase.mobile
```

安装包不包含测试证书、配对码或预置服务地址。实际连接需要自行部署的 HTTPS 实例。

### 用 SideKite 签名真机包

在 Mac 仓库根目录执行 `python3 scripts/package-ios.py`，构建成功后在 `release` 得到与工程版本一致的 `LittleCase-<版本>-iPhone-resign.ipa`。[打包脚本](../../scripts/package-ios.py)构建 iPhoneOS arm64 Release，先处理扩展再处理主应用，并在解包后复核三个目标。包中只有用于传递权限声明的本地临时签名，不含开发者证书私钥和设备描述文件。安装前必须重新签名。该命令不会登记设备、创建证书或上传应用。

1. 将 IPA 导入 [SideKite](https://sidekite.zhosix.com/faq/)。选择能为目标 iPhone 签名并支持推送的开发者团队。保留分享扩展和小组件，三个目标均需有效签名和匹配的描述文件。建议保留原标识 `org.littlecase.mobile`、`org.littlecase.mobile.Share` 和 `org.littlecase.mobile.Widget`。如果主标识有变，扩展也必须使用相应的新前缀。
2. 重签工具需要将 `LCRESIGN00` 占位前缀替换为真实签名的 App ID 前缀。三个目标的 [Keychain Access Groups](https://developer.apple.com/documentation/xcode/configuring-keychain-sharing) 都要包含“App ID 前缀 + 点 + 最终主应用标识”。扩展若仅有各自的访问组，将无法复用主应用的配对。换团队或更改主标识后，原凭据可能无法继续访问。
3. 主应用的 App ID 和描述文件必须授权 Push Notifications，重签结果需保留 [aps-environment](https://developer.apple.com/documentation/bundleresources/entitlements/aps-environment)。待签包声明 `production`。如果使用支持推送的开发描述文件，最终权限应按该文件匹配 `development`。不要选择移除推送或移除扩展。若签名材料不支持推送，即使安装成功也不能完成通知验收。
4. 在[服务端](../service/operations.md)配置相同团队的推送密钥，`LC_APNS_TOPIC` 使用最终主应用标识，`LC_APNS_ENV` 使用签名后的环境。安装后先配对，再开启提醒，另用一台设备发消息检查锁屏通知和点按跳转。

只有外部签名构建启用 `LITTLECASE_RESIGN`。编译时尚不知道最终签名的前缀，因此[连接存储](../../ios/Shared/Device.swift)通过不含凭据的临时钥匙串项读取默认组并立即清理，再按外层主应用标识限定实际读写。无法访问共享组时不会降级保存到明文。常规 Xcode 构建仍使用编译时配置的共享组。

## 使用

1. 按[服务手册](../service/operations.md)准备系统信任的 HTTPS 地址和一次性配对码。手机须能直接访问该站点。首次连接时扫码或手动输入地址和码，核对地址及设备名称后连接。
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
