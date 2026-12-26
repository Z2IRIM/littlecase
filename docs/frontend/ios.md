# iPhone 应用和扩展

## 扫码添加

[首次连接页](../../ios/App/Settings.swift)支持「扫码添加」及手动连接。在管理页或已授权设备的「设置 → 添加设备」生成邀请，然后在待接入的 iPhone 内扫码，核对显示的 HTTPS 地址和设备名称后点击「连接」。系统相机没有专属跳转链接。拒绝相机权限或无法识别时仍可手填。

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

1. 将 IPA 导入 [SideKite](https://github.com/zhosix/sidekite)。选择能为目标 iPhone 签名并支持推送的开发者团队。保留分享扩展和小组件，三个目标均需有效签名和匹配的描述文件。建议保留原标识 `org.littlecase.mobile`、`org.littlecase.mobile.Share` 和 `org.littlecase.mobile.Widget`。如果主标识有变，扩展也必须使用相应的新前缀。
2. 重签工具需要将 `LCRESIGN00` 占位前缀替换为真实签名的 App ID 前缀。三个目标的 [Keychain Access Groups](https://developer.apple.com/documentation/xcode/configuring-keychain-sharing) 都要包含“App ID 前缀 + 点 + 最终主应用标识”。扩展若仅有各自的访问组，将无法复用主应用的配对。换团队或更改主标识后，原凭据可能无法继续访问。
3. 主应用的 App ID 和描述文件必须授权 Push Notifications，重签结果需保留 [aps-environment](https://developer.apple.com/documentation/bundleresources/entitlements/aps-environment)。待签包声明 `production`。如果使用支持推送的开发描述文件，最终权限应按该文件匹配 `development`。不要选择移除推送或移除扩展。若签名材料不支持推送，即使安装成功也不能完成通知验收。
4. 在[服务端](../service/operations.md)配置相同团队的推送密钥，`LC_APNS_TOPIC` 使用最终主应用标识，`LC_APNS_ENV` 使用签名后的环境。安装后先配对，再开启提醒，另用一台设备发消息检查锁屏通知和点按跳转。

只有外部签名构建启用 `LITTLECASE_RESIGN`。编译时尚不知道最终签名的前缀，因此[连接存储](../../ios/Shared/Device.swift)通过不含凭据的临时钥匙串项读取默认组并立即清理，再按外层主应用标识限定实际读写。无法访问共享组时不会降级保存到明文。常规 Xcode 构建仍使用编译时配置的共享组。

## 检查更新

首次从 0.5.0 或更早版本升级时，需要先通过原签名工具或 [SideKite](https://github.com/zhosix/sidekite) 导入最新的待签 IPA 并覆盖安装。保留当前安装的团队、最终主标识和共享访问组，尤其注意旧签名工具自动添加的后缀。不要先卸载。详细要求见[真机签名](#用-sidekite-签名真机包)。

1. 0.7.1 起，配对后点页面标题，选择「设置 → 应用 → 检查更新」，立即查询并打开更新面板。检查期间重复点击沿用同一次请求。0.6.0 和 0.7.0 从「设置 → 关于 LittleCase → 检查更新」进入。保留的「关于 LittleCase」面板显示当前版本、构建号、稳定版通道和本机最终应用标识。长按标识可选中复制。
2. 自动检查默认开启。连接有效时进入前台最多每 24 小时请求一次版本清单。新版本通过设置入口提示，不中断编辑。关闭后可随时手动检查。「稍后提醒」推迟 24 小时，手动检查仍可立即使用。
3. 查看版本、大小与更新说明。系统满足要求后可点「下载更新」，下载时可以取消。检查失败、还未发布和已是最新版分别显示。旧服务需升级到支持[私有更新源](../service/operations.md#发布-iphone-更新)的版本并发布 IPA。
4. 出现「已校验，待签名」后，点「分享 IPA」，在系统菜单选择 SideKite。未出现时点「存储到文件」再从 SideKite 导入。退出面板会取消下载并释放临时包，已另存的副本保留。
5. 在 SideKite 完成签名和安装，重新打开 LittleCase 核对版本、配对和扩展。更新和续签各自独立。免费个人团队的描述文件有效期见 [Apple 账户说明](https://developer.apple.com/help/account/basics/about-your-developer-account)。应用不收集 Apple 账号、证书或私钥，不代办续签。

## 使用

1. 按[服务手册](../service/operations.md)准备系统信任的 HTTPS 地址和一次性配对码。手机须能直接访问该站点。首次连接时扫码或手动输入地址和码，核对地址及设备名称后连接。
2. 配对后默认进入 Box。本机在右侧，其他设备和 Agents 在左侧。输入文字后点上箭头发送。点「＋ → 照片」在系统相册勾选，确认即发送，取消不发送。选择「文件」仍须核对后点发送。空白草稿不显示发送箭头。文字和附件分别发送。点文字看全文，长按可复制全文。右上角的设备数量代表配对数量，不表示在线数量。
3. 左上角显示当前页名。点击标题，在 Box、历史和设置之间切换。通过标题菜单选回 Box，可继续阅读或编辑原草稿。历史按时间倒序显示。用「全部、文件、剪贴板、Agents」分类，结合关键词、来源名与类型筛选。筛选不影响 Box。两页都能点开图片和文件，长按看详情。表单、报告和交付附件保留在详情中。
4. 「设置 → 头像」或点击 Box 中自己的头像，在 18 款动物头像中选择本机头像。「设置 → 外观」调整明暗、主题色、字号和头像显示。还可在设置管理配对和文件规则、选择是否提醒。点击通知后始终用服务端最新数据加载条目。若系统拒绝通知、推送失败或手机离线，回前台后刷新核对。
5. 长按主屏幕添加小号或中号 LittleCase 小组件。点击最近条目直达应用，实际刷新时间由 [WidgetKit](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date) 决定。无连接时不生成新的私人内容快照，已显示的旧快照可能暂时保留。没有提供锁屏小组件。

### 批量照片

一次相册选择在本机 Box 和历史中显示为一组，点击后横滑或点底部缩略图切换。向下拖动适屏图片可关闭。点当前图片上方的文件名查看信息，下载和分享均针对当前原件。历史列表也能从下载菜单单独选择文件。相册多选按[系统有序选择](https://developer.apple.com/documentation/swiftui/view/photospicker%28ispresented%3Aselection%3Amaxselectioncount%3Aselectionbehavior%3Amatching%3Apreferreditemencoding%3A%29)处理。

主应用相册和文件选择器最多同时处理两项。每张照片独立上传、计限额和到期。回执次序不影响本机照片堆的勾选顺序，其他设备仍按服务端发布顺序显示。只把成功回执记录到[本机分组](../../ios/App/PhotoBatches.swift)，失败项按勾选序号提示。筛选只显示命中的成员，过期或缺失条目单独保留。重开应用可恢复该配对的组，解除配对清除索引。服务、其他设备、小组件和推送仍按原有单条记录处理。

### 选中文字

- 在消息详情或纯文本预览中选中文字，点「Send to LittleCase」。只发送选区。新内容到达不会覆盖本机剪贴板，应用不会在后台读取剪贴板。
- 在其他应用中，选中文字后打开系统分享，选「Send to LittleCase」，再点同名按钮。实际可分享内容由来源应用提供。分享扩展在明确提交后才开始传输。批量失败可从未完成项重试，取消不会删除已经成功的条目。
- iOS 27 可在「快捷指令」新建一个指令，依次添加「获取所选文本」和 LittleCase 的「Send to LittleCase」，把前一步输出传给「文字」。在支持选文的应用中选好内容后，主动运行该指令。快捷指令须在用户设备配置，IPA 不会改写其他应用的菜单。

### 附件预览与下载

在 Box 点文件或照片，或在历史点文件行进入全屏阅读器。点文件名查看来源、大小、收到时间和到期时间。点右上角下载按钮，将**原件**另存到系统“文件”中选定的位置，分享按钮另行调用系统分享。Box 文件卡、历史和详情附件也可直接下载。已导出标记只表示当前连接期间用户曾成功存储，应用不保存目的地，也不追踪系统文件后续的移动与删除。

- 图片覆盖 JPG、JPEG、PNG、HEIC、HEIF、TIF、TIFF、WebP、BMP、AVIF 和 GIF，解码能力取决于系统。图片 MIME 也会尝试解码。支持[服务端缩略图](../planning/streaming-thumbnails.md)的可见图片优先取小图，包括超过 6 MB 的原图。仅在没有小图能力或服务明确不支持时，才沿用 6 MB 以内自动取原件的规则。大图也可复用本机发送或手动打开时生成的缩略图。点按切换控件，双击或双指缩放。静态图预览长边最多 4096 像素，GIF 逐帧限 2048 像素并可暂停。
- [连接内缓存](../../ios/App/InboxCache.swift)按完整附件信息分别合并同一配对的缩略图请求和原件请求。预览和保存共用原件，各自接收进度，最后一个使用方退出时才取消传输。缩略图和不超过 12 MiB 的原件共享 40 MiB、64 个文件的内存预算，另存最近 20 条纯文字详情。内存警告释放内存副本。0.7.0 新增[受保护的磁盘缓存](../../ios/App/InboxDisk.swift)，在主应用的 Caches 目录按配对隔离首页和小原件，断开时清理。复用原件需在线请求首字节并核对范围和总长度。服务返回完整内容时按正常下载校验。通知、表单和报告仍向服务器取最新内容。
- 标题和箭头共享一个无边框按钮。标题栏常驻上行和下行速率，分别占一行，空闲时均显示 `0 KB/s`。传输开始、首批字节到达和结束会触发刷新。点击右侧速率或「设置 → 传输速率」查看近 30 秒曲线。手动下载时进度旁的速率表复用相同布局，百分比预留三位数字宽度。口径和验证范围见[速率与缓存记录](../planning/transfer-cache.md)。
- PDF 使用 PDFKit，左右翻页、缩放或通过缩略图跳转。DOC、DOCX、XLS、XLSX、PPT、PPTX、Pages、Numbers、Key、RTF 使用 [Quick Look](https://developer.apple.com/documentation/quicklook/qlpreviewcontroller)，页内手势、分页与工作表显示由系统和文件决定。
- TXT、MD、LOG、CSV、TSV、JSON、XML、HTML、JS、TS、CSS、PY 以 UTF-8 源文本阅读，最多 1,000,000 字节，支持调字号、自动换行、全选和按选区投递。不会执行脚本。TXT、MD、JSON、CSV 无法直接读取时仍可尝试 Quick Look。
- MP3、AAC、WAV、M4A、MP4、MOV、M4V 使用 AVFoundation，支持暂停、播放、拖动和前后十秒。可解码的音频展示按实际音量采样的波形。格式或编码无法打开时，可另存原件。
- 下载只访问授权的原件接口，禁止重定向，完成后校验字节数。取消不会标记已保存。预览中使用已下载的同一份临时原件导出，避免重复请求。原件过期或缺失后不可再下载，已另存的个人副本不受服务端清理影响。

## 源码边界

- [连接](../../ios/Shared/Device.swift)仅保存到设备钥匙串。[网络](../../ios/Shared/API.swift)只访问已配对 HTTPS 实例，禁止重定向，凭据失效时删除匹配的连接。共享访问组供主应用和两个扩展复用，不包含工具凭据。
- [收件箱状态](../../ios/App/Inbox.swift)在前台轮询版本，独立维护 [Box](../../ios/App/Room.swift) 和[历史](../../ios/App/History.swift)的分页与查询。服务端 0.5.0 起按鉴权设备标识判断发言人，遇到旧版缺少标识时不按名称推断本机。消息归属不改变收件箱的授权边界。
- [导航](../../ios/App/Home.swift)使用标题菜单切换页面。[输入栏](../../ios/App/RoomComposer.swift)使用系统照片和文件选择器。[详情](../../ios/App/EntryDetail.swift)展示报告、图表、交互回执与[附件预览](../../ios/App/FilePreview.swift)。[设置](../../ios/App/Settings.swift)和[设备页](../../ios/App/DeviceSettings.swift)处理外观、策略、配对和撤销。[选文](../../ios/App/SelectedText.swift)处理应用内菜单及快捷指令动作。
- [分享扩展](../../ios/Share/ShareViewController.swift)处理系统提供的文本、网页和文件。[小组件](../../ios/Widget/RecentWidget.swift)使用最近条目生成时间线及按标识打开的链接。推送与跳转由[应用入口](../../ios/App/LittleCaseApp.swift)处理。
- [APNs 服务](../../server/push.mjs)按新增条目发送通用提醒，不发送报告、任务、文件名、正文或配对凭据。推送令牌在设备关闭提醒或撤销时清除。通知失败不影响条目发布。配置见[服务手册](../service/operations.md)。

开发验证与正式分发分开记录。模拟器构建不能证明真机签名、系统分享入口、锁屏推送、主屏幕刷新或商店分发可用，详见 [0.6.0 更新验证记录](../planning/ios-update-06.md)、[0.5.0 源码验证记录](../planning/ios-room-05.md)、[0.4.0 验证记录](../planning/ios-viewer-release.md)、[0.3.0 验证记录](../planning/ios-room-release.md)和[初版验证记录](../planning/verification.md)。
