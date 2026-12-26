# iPhone 与 Windows 私有更新源

本次稳定源为 [iPhone 0.7.0 构建 7](../releases/ios-0.7.0.txt) 和 [Windows x64 0.6.0](../releases/windows-0.6.0.txt)，服务端为 0.8.0。后续交付遵循[发布客户端稳定版](../service/operations.md#发布客户端稳定版)。iPhone 沿用 SideKite 重签。Windows 首次安装见[桌面手册](../frontend/desktop.md#windows-客户端更新)。

| 交付 | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| iPhone 待签 IPA | 1093921 | b3f0aff903d5fea97da3914d25798f9091413018c2073c684745f0df332216ca |
| Windows x64 ZIP | 158773189 | 452460744cf379ac571e75d9336128c49cdf75ba8758b87688bb6db19dc398b7 |

## 实现边界

- 服务端在现有设备鉴权后按平台提供当前清单和对应摘要的文件，拒绝匿名、工具凭据及网页会话。只读挂载和更新文件独立于收件箱。新部署沿用已有挂载与配置，升级保留当前稳定包，无表结构调整。
- Windows 保留现有 ZIP 及按版本分目录的安装方式。[Electron 内置更新机制](https://www.electronjs.org/docs/latest/api/auto-updater)面向 MSIX 和 Squirrel.Windows。这里由主进程通过原配对 HTTPS 读取固定路径，禁止重定向。清单使用 RSA-3072、SHA-256 和 PKCS#1 v1.5 签名，覆盖平台、版本、大小、文件摘要和说明，签名私钥仅在发行电脑的当前 Windows 用户下可用。EXE 没有 Windows 发布者签名，首次安装依赖可信交付和独立核对摘要。
- Windows 客户端只允许比当前版本更高的三段式稳定版。下载到随机临时文件，主进程验证流长度和摘要，确认安装时复核在线清单。已安装的助手锁定文件后再验摘要，只提取受限目录，忽略包内安装脚本。安装目录已存在时停止，旧目录保留。用户草稿、待发附件和传输不应因打开更新面板而消失。

## 验证与回退

- Windows 通过 TypeScript、Vite、管理端构建和本地打包。隔离回环和实际交付包验证签名篡改、旧摘要拒绝、设备切换、自动检查间隔、取消、截断、重复安装和版本一致性。首次辅助安装返回失败，未定位到具体系统错误。随后两个独立目录安装与 Electron 联调成功。
- Electron 使用测试副本和模拟旧版本、临时设备及隔离的用户目录，核对[更新提示](../frontend/reference/windows-update.png)、[可安装状态](../frontend/reference/windows-update-ready.png)、320 × 440 小窗口、下载、安装与快捷方式。重启验收在隔离副本中记录新进程页面加载，读到版本 0.6.0。未替换用户实际安装或快捷方式。iPhone 真机签名安装和 APNs 范围见[构建记录](./transfer-cache.md)。
- 已在线核对原服务 0.7.0 的 18 个发行文件，发布 iPhone 包后经受管备份与回退流程升级到 0.8.0。升级后 18 个文件、健康状态、授权保留与文件规则检查通过。复核 iPhone 更新，再发布 Windows。两个平台均验证已配对清单、整包长度及摘要，未授权清单与安装包均返回 401。
- 若需停发，保留原件，在部署锁内移出对应 stable.json 并核对结果。修复后以更高版本补发，不替换旧版。服务回退使用本次 previous 目录内的 compose.yaml 和 console，只重建 app，复查服务、配对和 iPhone 更新。回退到 0.7.0 时 Windows 更新接口暂不可用。客户端回退需退出应用并手动启动保留的旧目录。
