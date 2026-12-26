import SwiftUI
import UserNotifications
import AVFoundation

struct PairDevice: View {
    @EnvironmentObject var inbox: Inbox
    @State private var address = ""
    @State private var name = "iPhone"
    @State private var code = ""
    @State private var busy = false
    @State private var scanning = false
    @State private var scannedOrigin: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:18) {
                    Text("连接到 room").font(.largeTitle.bold())
                    Text("从已连接的设备获取一次性配对码。").font(.subheadline).foregroundStyle(.secondary)
                    Button { Task { await scan() } } label: {
                        Label("扫码添加",systemImage:"qrcode.viewfinder").frame(maxWidth:.infinity,minHeight:36)
                    }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).disabled(busy)
                    TextField("HTTPS 服务地址",text:$address).keyboardType(.URL).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onChange(of: address) { _, value in
                            if let scannedOrigin, value != scannedOrigin { self.scannedOrigin = nil; code = "" }
                        }
                    TextField("设备名称",text:$name)
                    SecureField("一次性配对码",text:$code).textContentType(.oneTimeCode)
                if let scannedOrigin {
                    Text("将连接到 " + scannedOrigin + "，请核对地址后再连接。").font(.footnote)
                }
                if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red) }
                Button("连接") {
                    busy = true
                    Task {
                        defer { busy = false }
                        do {
                            inbox.client = try await API.pair(address,name:name,code:code)
                            code = ""
                            await inbox.refresh(force:true)
                        } catch { inbox.report(error) }
                    }
                }.font(.headline).frame(maxWidth:.infinity,minHeight:44).disabled(busy || code.isEmpty || name.isEmpty || address.isEmpty)
                }.textFieldStyle(.roundedBorder).padding(.horizontal,22).padding(.top,52)
            }.roomBackground().tint(RoomStyle.tint("海松"))
                .sheet(isPresented:$scanning) {
                    NavigationStack {
                        PairingCamera { text in
                            scanning = false
                            guard let text else { inbox.error = "相机不可用，请手动输入"; return }
                            guard let value = PairingPayload.parse(text) else {
                                inbox.error = "未识别到 LittleCase 配对码，请重新扫码或手动输入"; return
                            }
                            scannedOrigin = value.origin
                            address = value.origin
                            code = value.code
                        }
                        .navigationTitle("对准配对二维码")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { Button("取消") { scanning = false } }
                    }
                }
        }
    }

    // Request camera access only in response to an explicit scan action.
    private func scan() async {
        busy = true
        defer { busy = false }
        guard await AVCaptureDevice.requestAccess(for:.video) else {
            inbox.error = "请在系统设置中允许相机访问，或手动输入配对码"
            return
        }
        inbox.error = ""
        scanning = true
    }
}

struct SettingsView: View {
    @EnvironmentObject private var updates: AppUpdates
    @EnvironmentObject private var inbox: Inbox
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @State private var panel: Panel?
    private enum Panel: String, Identifiable {
        case avatar, appearance, paired, invite, rules, selected, updates, rates
        var id: String { rawValue }
    }

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                Button { panel = .avatar } label: {
                    HStack(spacing:12) {
                        let name = inbox.client?.device.device.name ?? "iPhone"
                        DeviceAvatar(source:name,size:49,local:true)
                        VStack(alignment:.leading,spacing:3) {
                            Text(name).font(.title3.bold())
                            Text(inbox.session != nil && inbox.error.isEmpty ? "当前设备 · 已连接" : "当前设备")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                        HStack(spacing:5) {
                            Text("头像")
                            Image(systemName:"chevron.right").font(.caption)
                        }.font(.subheadline).foregroundStyle(Color.accentColor)
                    }.contentShape(Rectangle())
                }.buttonStyle(RoomPress()).padding(.top,12).padding(.bottom,5)
                if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red).font(.caption) }
                group("连接") {
                    row("已配对设备","desktopcomputer","\(inbox.session?.devices.count ?? 0) 台",.paired)
                    Divider()
                    row("添加设备","qrcode","生成二维码",.invite)
                    if let api = inbox.client {
                        Divider()
                        TimelineView(.periodic(from:.now,by:1)) { _ in
                            let count = api.traffic.snapshot().jobs.count
                            row("传输速率","waveform.path.ecg",count > 0 ? "\(count) 项" : "空闲",.rates)
                        }
                    }
                }
                group("偏好") {
                    row("外观","sun.max",mode,.appearance)
                    Divider()
                    Toggle(isOn:Binding(get:{inbox.pushEnabled},set:{ value in Task { await reminders(value) } })) {
                        label("新内容提醒","bell")
                    }.frame(minHeight:56)
                    Divider()
                    let rule = inbox.session?.policy
                    row("文件规则","clock",rule.map { "\($0.hours) 小时 · \($0.mb) MB" } ?? "",.rules)
                }
                group("剪贴板") {
                    row("Send to LittleCase","paperplane","",.selected)
                }
                group("应用") {
                    row("检查更新","arrow.clockwise",updates.checking ? "正在检查" : (updates.badge ? "有新版本" : ""),.updates) {
                        updates.check(inbox)
                    }
                    Divider()
                    row("关于 LittleCase","info.circle",AppVersion.installed?.version ?? "",.updates)
                }
            }.padding(.horizontal,19).padding(.bottom,24)
        }
        .roomBackground()
        .sheet(item:$panel,onDismiss:{ updates.closePanel() }) { active in
            switch active {
            case .avatar: AvatarSheet()
            case .appearance: AppearanceSheet()
            case .invite, .paired: DeviceSettings(startInviting:active == .invite)
            case .rules: FileRules()
            case .updates: UpdatePanel()
            case .rates:
                if let api = inbox.client { RatePanel(traffic:api.traffic) }
            case .selected:
                VStack(alignment:.leading,spacing:16) {
                    Text("Send to LittleCase").font(.title2.bold())
                    Text("在消息详情中选中文字，轻点 Send to LittleCase，只发送选中的部分。")
                    Text("在其他应用中，选中文字后轻点“分享”，选择 Send to LittleCase，再点发送。")
                    Text("在 iOS 27 的“快捷指令”中，将“获取所选文本”的结果传给 Send to LittleCase，也可以用操作按钮运行。")
                    Text("不会监听系统剪贴板，也不会自动覆盖其他设备的剪贴板。").font(.footnote).foregroundStyle(.secondary)
                }.padding(24).presentationDetents([.medium,.large])
            }
        }
    }

    // Settings sections share a lightweight, touch-sized row treatment within this tab.
    private func group<Content:View>(_ title:String,@ViewBuilder content:()->Content) -> some View {
        VStack(alignment:.leading,spacing:8) {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
            VStack(spacing:0,content:content).padding(.horizontal,15)
                .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:21))
        }
    }

    // Keep label widths independent of the chosen symbol.
    private func label(_ title:String,_ icon:String) -> some View {
        HStack(spacing:11) {
            Image(systemName:icon).foregroundStyle(Color.accentColor).frame(width:24)
            Text(title).font(.body)
        }
    }

    // Run explicit actions on tap only, before presenting the shared detail sheet.
    private func row(_ title:String,_ icon:String,_ value:String,_ target:Panel,action:(() -> Void)? = nil) -> some View {
        Button {
            action?()
            panel = target
        } label: {
            HStack {
                label(title,icon)
                Spacer()
                Text(value).font(.subheadline).foregroundStyle(.secondary)
                Image(systemName:"chevron.right").font(.caption).foregroundStyle(.secondary)
            }.frame(minHeight:56).contentShape(Rectangle())
        }.buttonStyle(RoomPress())
    }

    // Request OS permission only when the user enables alerts.
    private func reminders(_ enabled: Bool) async {
        if !enabled { await inbox.configurePush(nil); return }
        do {
            guard try await UNUserNotificationCenter.current().requestAuthorization(options:[.alert]) else {
                throw Message("请在系统设置中允许通知")
            }
            UIApplication.shared.registerForRemoteNotifications()
        } catch { inbox.report(error) }
    }
}

private struct AppearanceSheet: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @AppStorage("lc.accent") private var accent = "海松"
    @AppStorage("lc.size") private var size = 15
    @AppStorage("lc.avatars") private var avatars = true
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:18) {
                    Picker("外观",selection:$mode) {
                        ForEach(["跟随系统","浅色","深色"],id:\.self) { Text($0).tag($0) }
                    }.pickerStyle(.segmented)
                    Text("主题色").font(.subheadline).foregroundStyle(.secondary)
                    HStack {
                        ForEach(RoomStyle.tones,id:\.self) { tone in
                            Button { accent = tone } label: {
                                Circle().fill(RoomStyle.tint(tone)).frame(width:44,height:44)
                                    .overlay { if tone == accent { Image(systemName:"checkmark").foregroundStyle(RoomStyle.onTint).bold() } }
                            }.frame(maxWidth:.infinity).accessibilityLabel(tone)
                        }
                    }
                    Text("消息字号").font(.subheadline).foregroundStyle(.secondary)
                    Picker("消息字号",selection:$size) {
                        Text("小").tag(14)
                        Text("标准").tag(15)
                        Text("大").tag(17)
                    }.pickerStyle(.segmented)
                    HStack(alignment:.top,spacing:9) {
                        Text("好，放在游记的第一页。").font(.system(size:CGFloat(size))).padding(14)
                            .foregroundStyle(RoomStyle.onTint).background(RoomStyle.tint(accent),in:RoundedRectangle(cornerRadius:19))
                        if avatars { DeviceAvatar(source:"",local:true) }
                    }.frame(maxWidth:.infinity,alignment:.trailing)
                    Toggle("显示设备头像",isOn:$avatars)
                }.padding(20)
            }
            .navigationTitle("外观").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
        }.presentationDetents([.fraction(0.66),.large])
        .preferredColorScheme(mode == "跟随系统" ? nil : (mode == "浅色" ? .light : .dark))
    }
}

private struct FileRules: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    @State private var hours = ""
    @State private var mb = ""
    @State private var saving = false
    var body: some View {
        NavigationStack {
            Form {
                LabeledContent("保留时长（小时）") { TextField("小时",text:$hours).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                LabeledContent("单件上限（MB）") { TextField("MB",text:$mb).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                Text("只对之后开始的上传生效，到期后删除原件。1 MB 为 100 万字节。").font(.caption)
                if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red) }
            }
            .navigationTitle("文件规则").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("保存") { Task { saving = true; await savePolicy(); saving = false } }.disabled(saving)
                }
            }
            .onAppear {
                if let policy = inbox.session?.policy { hours = String(policy.hours); mb = String(policy.mb) }
            }
        }.presentationDetents([.medium,.large])
    }

    // The server validates the new rule and publishes it to every device.
    private func savePolicy() async {
        guard let api = inbox.client, let h = Int(hours), let m = Int(mb), h>0, m>0 else {
            inbox.error = "请输入正整数"; return
        }
        do {
            _ = try await api.data("file-policy","PUT",JSONEncoder().encode(["hours":h,"mb":m]))
            await inbox.refresh(force:true)
            dismiss()
        } catch { inbox.report(error) }
    }

}
