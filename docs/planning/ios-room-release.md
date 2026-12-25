# iPhone 0.3.0 与服务端 0.5.0

## 交互与兼容性

iPhone 以 room 为首屏，历史页保留原收件箱查询，设置集中管理外观、配对、提醒和文件规则。同一份消息只有一条服务端记录。参考 [Signal 的个人会话](https://support.signal.org/hc/en-us/articles/360043272451-Note-to-Self)和[媒体与文件查找](https://support.signal.org/hc/en-us/articles/360007317471-View-and-save-media-or-files)，会话用于立即发送和打开，历史用于查找。验收时分别检查同名设备归属、搜索隔离、附件原件打开和手动投递。

- 0.4.0 的消息只给出来源名。0.5.0 在已有所有者查询和详情中返回写入时保存的设备标识，历史消息也适用。无表结构变更、数据回填、新授权或跨用户共享。旧客户端忽略新增字段。旧服务缺少标识时，新客户端不会用名称把消息误判为本机。
- iOS 17 起可安装。以 iOS 26.5 SDK 构建，底部使用系统 TabView，支持时输入控件采用 [Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/323/)，旧系统沿用系统材质。图片直接解码，文档按 [Quick Look](https://developer.apple.com/documentation/quicklook/qlpreviewcontroller) 能力打开。即使服务按通用二进制返回原件，也可处理常用图片。
- [UIKit 编辑菜单](https://developer.apple.com/documentation/uikit/uieditmenuinteraction)由提供文本视图的应用控制。详情及纯文本预览使用选区菜单，其他应用使用系统分享扩展，或手动组合 [iOS 27 获取所选文本](https://www.macstories.net/stories/ios-and-ipados-27-review/12/)与 App Intent。来源应用决定能提供哪些内容。步骤见 [iPhone 使用说明](../frontend/ios.md#选中文字)。
- Windows 0.3.1 发行包仍内置服务端 0.4.0，可以连接 0.5.0。当前源码中的升级流程新增从 0.4.0 向 0.5.0 升级的路径。本次没有替换 Windows 安装包。

## 验证范围

| 范围 | 结果 |
| --- | --- |
| 隔离服务 | 两台同名设备的消息查询与详情分别携带正确标识。匿名及工具凭据不能读取。核对配对码作废、复用边界和移动会话。Node 语法检查与管理页构建通过 |
| 实际 VPS | 0.4.0 升级到 0.5.0，先在 VPS 本机备份并校验。原授权、文件策略和数据保留。检查数据库、HTTPS、授权查询与匿名拒绝。17 个部署文件的 SHA-256 均匹配。应用挂载只读，上游只绑定回环，未部署公网管理页。未向私人收件箱发送测试内容 |
| 真机包 | Xcode 26.6 的 arm64 Release 构建通过。重签前校验主应用、分享扩展、小组件、共享钥匙串和主应用推送声明。回传后核对哈希与主应用的 Send to LittleCase 动作元数据 |
| 模拟器 | 使用隔离应用入口和本地示例文件。核对[三个主页面](../frontend/inbox-preview.md#iphone-030)、深色、同名设备、有文字的输入框、外观、JPEG、PDF、纯文本及未知格式的保存入口。直接调用文本视图的菜单代理并触发动作，验证选区含表情时只传指定内容、空选区无操作。文件样本替代网络下载，未连生产服务 |
| 待真机验证 | 按 [SideKite 签名要求](../frontend/ios.md#用-sidekite-签名真机包)安装后，核对 iOS 27 显示、跨应用分享与快捷指令、相机扫码、照片和文件选择、真实网络互传、其他文档格式、小组件及 APNs 送达 |

## 回退

iPhone 可使用原 0.2.0 包按相同团队、标识和共享组重签。更换签名身份或丢失连接时需重新配对。服务端兼容旧客户端，可独立保留 0.5.0。若需退回 0.4.0，先核实上一次保留的发布目录、Compose 和管理入口，按[服务端回退步骤](./unified-release.md#回退)仅切换程序并复核授权和健康状态。回退后客户端无法按标识判断发言人。恢复备份会影响新消息和设备授权，需要另行确认。
