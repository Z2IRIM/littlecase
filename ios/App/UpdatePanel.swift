import SwiftUI

// About and update actions share the appearance of the existing settings sheet.
struct UpdatePanel: View {
    @EnvironmentObject private var inbox: Inbox
    @EnvironmentObject private var updates: AppUpdates
    @Environment(\.dismiss) private var dismiss
    @AppStorage("lc.automaticUpdates") private var automatic = true
    @State private var exporting: LocalOriginal?
    @State private var saved = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:15) {
                    VStack(alignment:.leading,spacing:0) {
                        HStack(spacing:12) {
                            Image("LittleCaseMark").resizable().frame(width:44,height:44)
                                .clipShape(RoundedRectangle(cornerRadius:10,style:.continuous))
                                .accessibilityHidden(true)
                            VStack(alignment:.leading,spacing:3) {
                                Text("LittleCase").font(.headline)
                                Text((AppVersion.installed?.title ?? "版本未知") + " · 稳定版")
                                    .font(.subheadline).foregroundStyle(RoomStyle.caption)
                            }
                        }.padding(.vertical,16)
                        Divider()
                        Toggle("自动检查更新",isOn:$automatic).frame(minHeight:56)
                    }.padding(.horizontal,16).background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:21))
                    Text(automatic ? "回到前台时每天检查一次，只在你确认后下载。" : "仅在轻点“检查更新”时获取版本信息。")
                        .font(.footnote).foregroundStyle(RoomStyle.caption)
                    if let offer = updates.offer { releaseCard(offer) }
                    if !updates.failure.isEmpty {
                        Text(updates.failure).font(.subheadline).foregroundStyle(.red)
                    } else if !updates.status.isEmpty {
                        Label(updates.status,systemImage:"checkmark.circle").foregroundStyle(Color.accentColor)
                    }
                    actions
                    signing
                }.padding(19)
            }
            .roomBackground()
            .navigationTitle("关于 LittleCase").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.confirmationAction) { Button("完成") { dismiss() } }
            }
            .sheet(item:$exporting) { local in
                OriginalExporter(original:local,file:nil) { saved = true }
            }
        }
        .onAppear {
            if updates.badge && updates.offer == nil && updates.failure.isEmpty { updates.check(inbox) }
        }
    }

    // Render operator notes as plain text and distinguish a verified file from an installed build.
    private func releaseCard(_ offer: UpdateRelease) -> some View {
        VStack(alignment:.leading,spacing:10) {
            if let percent = updates.percent {
                HStack {
                    Text("正在下载").bold()
                    Spacer()
                    Text("\(percent)%").monospacedDigit()
                }
                ProgressView(value:Double(percent),total:100).accessibilityLabel("安装包下载进度")
            } else if updates.verified != nil {
                Label("已校验，待签名",systemImage:"checkmark.shield.fill").bold().foregroundStyle(Color.accentColor)
            } else {
                Text("发现新版本").font(.headline)
            }
            Text(offer.target.title + " · " + offer.size).font(.subheadline).foregroundStyle(RoomStyle.caption)
            if updates.verified != nil {
                Text("在分享菜单选择 SideKite，或将 IPA 存储到“文件”后从 SideKite 导入。").font(.subheadline)
            } else {
                if !offer.notes.isEmpty { Text(verbatim:offer.notes).font(.subheadline) }
                if !offer.supported { Text("需要 iOS \(offer.minimumOS) 或更高版本").foregroundStyle(.orange) }
            }
        }.frame(maxWidth:.infinity,alignment:.leading).padding(16)
            .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:21))
    }

    // Hand off only a verified, local file. The system owns the user's choice of app or destination.
    @ViewBuilder private var actions: some View {
        if let file = updates.verified {
            ShareLink(item:file.url) { primary("分享 IPA","square.and.arrow.up") }.buttonStyle(RoomPress())
            Button { exporting = file } label: {
                Label(saved ? "已存储，再存一份" : "存储到文件",systemImage:saved ? "checkmark" : "folder")
                    .frame(maxWidth:.infinity,minHeight:44)
            }
        } else if updates.percent != nil {
            Button("取消下载") { updates.cancelDownload() }.frame(maxWidth:.infinity,minHeight:44)
        } else if updates.checking {
            ProgressView("正在检查更新").frame(maxWidth:.infinity,minHeight:54)
        } else if let offer = updates.offer {
            if offer.supported {
                Button { saved = false; updates.download(inbox) } label: {
                    primary(updates.failure.isEmpty ? "下载更新" : "重新下载","arrow.down.circle")
                }.buttonStyle(RoomPress())
            }
            HStack {
                Button("稍后提醒") { updates.later(); dismiss() }.frame(maxWidth:.infinity,minHeight:44)
                Button("重新检查") { updates.check(inbox) }.frame(maxWidth:.infinity,minHeight:44)
            }
        } else {
            Button { updates.check(inbox) } label: { primary("检查更新","arrow.clockwise") }.buttonStyle(RoomPress())
        }
    }

    // Retain the room accent and legible text across all four accent choices.
    private func primary(_ title: String, _ icon: String) -> some View {
        Label(title,systemImage:icon).font(.headline).frame(maxWidth:.infinity,minHeight:50)
            .foregroundStyle(RoomStyle.onTint).background(Color.accentColor,in:Capsule())
    }

    // The installed identifier can differ from the original package after third-party re-signing.
    private var signing: some View {
        VStack(alignment:.leading,spacing:10) {
            if let identifier = Bundle.main.bundleIdentifier {
                VStack(alignment:.leading,spacing:6) {
                    Text("本机应用标识").foregroundStyle(RoomStyle.caption)
                    Text(verbatim:identifier).textSelection(.enabled).font(.system(.footnote,design:.monospaced))
                }.frame(maxWidth:.infinity,alignment:.leading).padding(16)
                    .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:21))
            }
            Text("在 SideKite 中沿用原签名团队和最终应用标识，保留两个扩展、共享钥匙串和推送权限。请勿先卸载旧版。")
                .foregroundStyle(RoomStyle.caption)
        }.font(.footnote)
    }
}
