# 私有服务运行与维护

一套实例供一位所有者使用。只运行一个服务进程。服务、数据目录和网络入口都需要在发送设备关机后保持在线。选择受维护且已更新安全补丁的 Node.js 24 LTS 或更新的兼容版本。开发验证用 Node 24.14、npm 11.9 和内置 node:sqlite，后者在该环境仍标为实验性。

## 用桌面应用部署

1. 准备独立 Linux VPS，建议 Ubuntu 24.04，支持 x64 或 ARM64。需要 Python 3.9 以上、OpenSSL、systemd、至少 2 GB 可用空间和可用的 root 或免交互 sudo。桌面端需要系统 OpenSSH。请将域名的 A 和 AAAA 记录指向该主机。
2. 在[桌面端](../frontend/desktop.md)选择「部署到我的 VPS」。可复用已信任的 SSH 配置。手填连接时通过 VPS 控制台独立核对 ED25519 指纹，支持系统密钥、选择密钥文件或由原生窗口按次询问密码。已有固定指纹变更时先在提供商处核对。切勿关闭身份检查。
3. 确认域名、端口和首次建库的文件规则。向导预填 24 小时和 100 MB，仅在确认首次部署时生效。已有实例走连接路径，保留原规则与数据。已有 Docker 和 Compose v2 时直接使用，缺少组件时仅支持使用 Ubuntu 软件源安装确认页列出的组件。
4. 80 和 443 空闲时，[部署程序](../../control/provision.py)使用固定摘要的 Node 和 Caddy 镜像配置自动 HTTPS。已有网站占用端口时保留原站点，可选择自行接入反向代理。将域名转发到本机 `https://127.0.0.1:18443`，信任 `/opt/littlecase/tls/upstream.crt`，保留 Host、事件流和上传大小，代理应在本机 443 也能通过该域名完成 TLS 校验。应用上游仅绑定回环。
5. 等待证书或中断时选择「继续上次部署」。重新探测同一实例，沿用远端保存的安装进度与原数据库。成功后电脑自动配对，可直接生成二维码添加手机。更换电脑用「找回服务管理权限」，找不到实例时直接返回。连接未完成时先检查服务与授权，再决定是否重新操作。

日常维护见[私有管理页](./console.md)。0.10.0 的[缩略图依赖与升级边界](../planning/streaming-thumbnails.md)沿用[原件到期与维护](../planning/expiry-09.md)规则。历史记录见[统一部署入口交付记录](../planning/unified-release.md)、[0.5.0 升级记录](../planning/ios-room-release.md)和 [0.6.0 更新源交付记录](../planning/ios-update-06.md)。部署参考 [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)、[反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)和 [Ubuntu Compose v2](https://packages.ubuntu.com/noble/docker-compose-v2)。

## 单独运行 API

服务默认只提供 API。0.10.0 起，手动部署须连同 `server/package.json` 与 `server/package-lock.json` 一起传输，在目标平台从项目根目录执行 `npm ci --prefix server --ignore-scripts --include=optional --no-audit --no-fund`。不要从 Windows 复制原生依赖到 Linux。受管部署自动在独立容器中安装锁定的预编译依赖，切换前需要能访问 npm 官方源。启用桌面管理还需要上述受管布局。核对发行包 SHA-256 后解压到新目录。从包根目录直接使用 `node server/admin.mjs` 代替下文的 `npm run admin --`，以 `node server/main.mjs` 启动。非 API 路径返回空白 404，匿名访问 `/api/session` 返回 401。桌面客户端在本机加载界面，无需公网首页。

0.5.0 的所有者列表和详情增加 `deviceId`，取自写入时的已鉴权设备。同名设备可据此区分。工具通道仍不能获取列表或详情。旧客户端可忽略该字段。Windows 0.3.1 发行包内置的是 0.4.0，连接新版时可继续收发，不能用旧包下发新版。

从源码构建桌面客户端时，在构建机执行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm run build
```

旧站点如明确需要保留浏览器访问，需另行构建并部署匹配的 `web/dist`，且显式设置 `LC_WEB=1` 后重启。此操作会在站点开放网页客户端、网页配对和 Cookie 会话。常规 VPS 部署保持关闭，管理页始终独立。

## 首次部署

已安装[私有管理页](./console.md)的实例可以直接在「设备授权」生成首个配对码。以下命令行入口继续可用。二维码和手动码共用同一份一次性邀请，扫码后仍需在目标设备上确认连接。管理入口不经公网反代。

在服务账户的环境中设置下列变量。不要把真实配置、证书或数据目录放入仓库。所有目录均由当前服务账户独占，使用操作系统权限和加密磁盘保护原件与数据库。

| 环境变量 | 含义 |
| --- | --- |
| `LC_DATA` | 实例的绝对目录路径。父目录已存在，目标目录在初始化前应不存在。拒绝链接与 Web 子目录 |
| `LC_ORIGIN` | 与证书主机名一致的 HTTPS 站点根地址，包括非标准端口。客户端统一使用这个地址 |
| `LC_TLS_CERT` | 包含服务端证书和中间证书的 PEM 文件路径 |
| `LC_TLS_KEY` | 对应私钥文件路径，仅允许服务账户读取 |
| `LC_BIND` | 可选的绑定地址。省略时只监听本机。部署者根据受信网络明确设置，监听端口取自站点地址 |

1. 准备客户端信任的有效证书。使用代理时保留原始 Host，代理至服务的链路也使用经校验的 HTTPS。关闭事件流缓冲，允许长连接，上传限额应能容纳计划中的最大单件。不要记录请求正文、Cookie、授权头、私有路径或查询词。
2. 管理端执行 `npm run admin -- init <小时数> <单件MB数>`，用两个正整数替换占位符。1 MB 为 1,000,000 字节。没有隐含默认值。执行 `npm start` 启动服务。
3. 在使用相同环境的另一交互终端运行 `npm run admin -- pair`，在客户端输入 HTTPS 服务根地址、设备名称和一次性配对码。配对码五分钟内有效，终端不应录屏或重定向。后续从已连接设备顶栏的连接状态进入设备管理，添加另一台设备或撤销已丢失的设备。
4. 使用两台设备分别配对，核对双向收发和撤销。活跃连接后台续期，当前工程参数为 90 天有效、剩余不足 30 天续期。已经过期或被撤销的设备须重新配对。
5. 全部设备丢失时，从服务管理端执行 `npm run admin -- reset-connections --revoke-all` 撤销全部连接及未用配对码，再运行 `pair`。仅在确需重置所有设备时执行。

## 发布客户端稳定版

后续 iPhone、Windows 正式交付的更新默认都发布到已核对的私有稳定源。每个平台独立升版、发布和验收。预览、调试副本及测试构建不进此通道。发布只更新清单和安装包，无需重启，不向 room 发消息，也不会自动安装到设备。

1. 核对发行源码、版本、构建结果与本次验证，保存构建机独立取得的 SHA-256，按平台在 `docs/releases/` 记录 UTF-8 说明。Windows 管理电脑沿用同一实例的本机 SSH 文件密钥配置、公钥绑定和所有者配对。发布工具只在源码目录运行。确认服务端支持目标通道，Windows 要求 0.8.0 起。
2. 按平台执行下方命令，变量分别为已核对的安装包、构建摘要与说明路径。每次只运行要发布的平台。Windows 的[签名脚本](../../scripts/sign-windows.ps1)从本机 CNG 打开发行密钥，生成同名 ZIP 的 `.json` 清单。私钥不可导出，应用只内置[公钥](../../desktop/update-key.json)。保留原签名电脑和系统用户，日常发布不可重新初始化密钥。丢失密钥时停发 Windows 更新，需要通过可信渠道手动安装带新公钥的版本。

```powershell
node scripts/publish-release.mjs publish ios $Ipa $IpaHash $IosNotes

./scripts/sign-windows.ps1 -Archive $Zip -SHA256 $ZipHash -Notes $WindowsNotes
node scripts/publish-release.mjs publish windows $Zip $ZipHash $WindowsNotes
```

3. [本机发布入口](../../scripts/publish-release.mjs)核对配对和管理来源，[接收程序](../../scripts/publish-managed.py)复核容器只读挂载、传输摘要和版本。它与服务升级共用互斥锁，按摘要保存完整原件后原子切换清单。版本倒退、同版本替换及未完整接收均不会切换。发布完成后自动验证两条匿名请求均为 401、已配对清单和完整文件摘要。每次正常发布会传输两次安装包大小的流量，上传和回读各一次。若网络中断或结果不明，先把命令的 `publish` 换成 `verify` 只读复核。
4. 服务自 0.8.0 起的受管升级同时保留两个通道的当前原件与清单。私有文件位于应用只读挂载的 `ios-updates/` 和 `windows-updates/`，不要放入静态站点。Windows 仅允许设备读取 `GET /api/updates/windows/stable` 和当前摘要的 `GET /api/updates/windows/<sha256>.zip`。ZIP 上限 512 MiB，清单上限 32 KiB，更新说明上限 8192 字节。发布记录和回退见[双端验证](../planning/client-updates.md)。

## 发布 iPhone 更新

服务端 0.6.0 起支持私有稳定版源。发布权限由主机文件系统控制。API 不提供上传更新、写入清单或更改下载来源的入口。仅在信任已配对实例及其管理员时才安装。

- Mac 构建和签名要求见 [iPhone 构建](../frontend/ios.md#用-sidekite-签名真机包)。从构建输出单独取得 SHA-256。把已验证的待签 IPA、UTF-8 更新说明以及[发布脚本](../../scripts/publish-ios.py)通过原有 SSH 管理通道传入主机私有工作目录。无需上传证书、私钥或配对文件。
- 在宿主机上确认当前容器的只读 `/app` 对应的发布目录。下例适用于受管布局，在有写权限的管理员终端执行。将环境变量设为已核对的主机发布目录、IPA 文件、来自构建机的摘要和说明文件。单机自建环境若发布及运行使用同一用户，可省略组参数。

```sh
python3 -I -B publish-ios.py "$SERVICE_ROOT" "$IPA_FILE" "$BUILD_SHA256" "$RELEASE_NOTES" --group littlecase
```

- 在同一实例上串行发布。脚本检查三个 iPhoneOS 目标、标识、版本、构建号、最低系统版本及包摘要。在服务目录创建与 `server/` 同级的 `ios-updates/`，先写入以 SHA-256 命名的原件，再原子替换 `stable.json`。同版同构建不允许替换内容。仅发布 IPA 无需重启。受管升级自 0.7.0 起保留当前 IPA。手动切换目录需复核并迁移更新源，保留旧目录以便回退。原件过期清理不涉及此目录。
- [读取接口](../../server/updates.mjs)沿用设备授权。已配对所有者通过 `GET /api/updates/ios/stable` 读取版本、构建号、最低 iOS、原始包标识、字节数、SHA-256 及说明。下载使用 `GET /api/updates/ios/<sha256>.ipa`，只能访问当前清单对应的包。工具凭据、网页会话和匿名请求均无权下载。无发布或请求旧摘要返回 404。说明限 8192 个 UTF-8 字节，清单限 32 KiB，IPA 限 256 MiB。
- 发布后用已配对客户端核对清单和整包摘要，并验证匿名请求返回 401。客户端核对的摘要来自同一 HTTPS 实例。若管理员权限或实例已被入侵，应暂停安装，独立核对构建来源与设备授权。

## 外部通知发布

自 0.7.0 可选。服务端默认不对外发布。配置单一接收端并通过受保护的环境文件注入 LC_NOTIFY_KEY。使用相同主机时设置 LC_NOTIFY_SOCKET 为 `/run/notifications/publish.sock`，将专用套接字目录只读挂到父目录。远程接收端改设 LC_NOTIFY_ORIGIN 为受信任的 HTTPS 根地址。两种模式互斥。拒绝重定向，凭据与现有设备授权分离。

新增条目时向 `POST /v1/messages` 发布固定标题「有新内容」和条目 UUID。无文件名、文字、剪贴板、设备名或下载地址。PushHub 的订阅和勿扰设置独立，需要在主屏幕网页应用中主动配对和订阅。两种推送都启用时可能收到两次提醒。见[验证和回退](../planning/pushhub-07.md)。

## 可选的 iPhone 推送

不开启时无需 Apple 开发者配置。服务不会连接 APNs，手机仍能主动刷新。开启时在服务运行环境中配置以下五项，重启服务，并从已签名的 iPhone 应用中主动开启提醒。

| 变量 | 值 |
| --- | --- |
| `LC_APNS_KEY` | APNs 私钥文件的绝对路径，仅限服务账户读取 |
| `LC_APNS_KEY_ID` 与 `LC_APNS_TEAM` | 密钥标识及团队标识 |
| `LC_APNS_TOPIC` | 主应用的 Bundle ID |
| `LC_APNS_ENV` | development 或 production，与签名后的权限一致 |

[推送服务](../../server/push.mjs)使用 HTTP/2 和 Apple 指定的提供方令牌。注册时从当前序号开始订阅新增条目，仅发送通用提醒与不携带授权的条目标识。未设置持久重试队列，服务中断或手机离线时不能保证送达。接口依据见 [Apple 推送请求](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)。设备侧流程见 [iPhone 指南](../frontend/ios.md)。

## 文件到期与维护

- 文件开始上传时锁定规则，落盘成功后计时。新请求在到期时立即失效，已有下载可继续。在线每 15 秒尝试清理，重启先复核。服务停止时运行 `npm run admin -- cleanup` 复核并查看各状态数量。`cleanup-failed` 表示磁盘清理仍待处理，应检查权限、占用与空间。记录保留，原件无法读取。
- 自 0.9.0 起，管理页、命令行和升级程序均不再创建或恢复数据备份，避免已到期原件在独立副本中长期保留。文件规则仅影响之后开始的上传。用户另行下载或导出的文件由用户管理。
- 离线清理用独占锁避免并发写入。升级前核对实例与数据完整性，升级失败只回退服务程序及配置。存量副本处理与兼容边界见[移除数据备份](../planning/expiry-09.md)。

## 实现边界

- [HTTPS 入口](../../server/http.mjs)校验主机、来源、设备和工具通道。[设备连接](../../server/devices.mjs)管理一次性配对、撤销与续期。[事件流](../../server/events.mjs)只传状态变更，客户端回查真实内容。
- [数据库](../../server/data.mjs)使用 SQLite 外键和事务。首次打开版本 1 的实例时自动在事务中增加空的通知表并升级到版本 2。未知版本拒绝启动。回退程序前须确保目标程序支持现有数据库版本。
- [时间流](../../server/inbox.mjs)先过滤再分页，操作标识用来核对重试。[文件](../../server/files.mjs)以内部标识定位，先记录临时对象，写完再发布。[离线维护](../../server/maintenance.mjs)负责清理操作的独占锁。
- [React 收件箱](../../web/src/main.tsx)保留连接、选中状态和草稿。列表查询、投递和详情分别在 Timeline、Transfers、Compose 和 Detail 内处理。配对和撤销由 Connection 处理。当前业务视图未抽取新的通用组件。
- Web 与桌面共用同一重连逻辑。每个已连接视图同时只保留一条事件流。遇到停服等错误，主动关闭旧订阅，按 3、6、12、24、30 秒间隔恢复，之后最多间隔 30 秒。手动重连和恢复前台可立即重试。按最后收到的事件序号补变更，普通会话查询不会抢先推进序号。日志只保留最近 1000 个变更，超出时重新查询当前内容，无法保证补发所有历史通知。服务端撤销后终止重试。参见 [HTML 事件流连接规则](https://html.spec.whatwg.org/multipage/server-sent-events.html)。

设备添加和撤销路径参考 [Signal 的已关联设备管理](https://support.signal.org/hc/en-us/articles/360007320551-Linked-Devices)，LittleCase 支持服务器管理端恢复。文件预览与下载边界参照 [OWASP 上传安全指南](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)。
