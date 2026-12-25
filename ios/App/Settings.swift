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
            Form {
                Section("连接收件箱") {
                    Button { Task { await scan() } } label: {
                        Label("扫码添加",systemImage:"qrcode.viewfinder")
                    }.disabled(busy)
                    TextField("HTTPS 服务地址",text:$address).keyboardType(.URL).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onChange(of: address) { _, value in
                            if let scannedOrigin, value != scannedOrigin { self.scannedOrigin = nil; code = "" }
                        }
                    TextField("设备名称",text:$name)
                    SecureField("一次性配对码",text:$code).textContentType(.oneTimeCode)
                }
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
                }.disabled(busy || code.isEmpty || name.isEmpty || address.isEmpty)
            }.navigationTitle("LittleCase")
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
    @EnvironmentObject var inbox: Inbox
    @Environment(\.dismiss) var dismiss
    @State private var hours = ""
    @State private var mb = ""
    @State private var code = ""
    @State private var revoking: Device?
    @State private var qr: UIImage?
    @State private var issuing = false
    @State private var pendingID: String?
    @State private var expires = Date.distantPast

    var body: some View {
        NavigationStack {
            Form {
                if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red) }
                Section("文件设置") {
                    LabeledContent("保留时长（小时）") { TextField("小时",text:$hours).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                    LabeledContent("单件上限（MB）") { TextField("MB",text:$mb).keyboardType(.numberPad).multilineTextAlignment(.trailing) }
                    Text("只对之后开始的上传生效。1 MB 为 100 万字节。").font(.caption)
                    Button("保存设置") { Task { await savePolicy() } }
                }
                Section("设备管理") {
                    ForEach(inbox.session?.devices ?? []) { device in
                        HStack {
                            Text(device.name+(device.id == inbox.session?.id ? " · 当前" : ""))
                            Spacer()
                            Button("撤销",role:.destructive) { revoking = device }
                        }
                    }
                    Button("添加设备") { Task { await invite() } }.disabled(issuing)
                    if !code.isEmpty {
                        if let qr {
                            Image(uiImage:qr).interpolation(.none).resizable().scaledToFit()
                                .frame(width:184,height:184).padding(20).background(.white)
                                .frame(maxWidth:.infinity).accessibilityLabel("配对二维码")
                        }
                        Text("5 分钟内有效，扫码或输入一次性配对码。").font(.caption)
                        Text(code).textSelection(.enabled).font(.system(.footnote,design:.monospaced))
                    }
                }
                Section("通知") {
                    Toggle("提醒所有新条目",isOn:Binding(get:{inbox.pushEnabled},set:{ value in Task { await reminders(value) } }))
                    Text("锁屏只显示有新内容。").font(.caption)
                }
            }.navigationTitle("设置")
                .toolbar { Button("完成") { dismiss() } }
                .task(id:code) { if !code.isEmpty { await watchInvitation(code) } }
                .task(id:code) { if !code.isEmpty { await expireInvitation(code) } }
                .onAppear {
                    if let policy = inbox.session?.policy { hours = String(policy.hours); mb = String(policy.mb) }
                }
                .confirmationDialog("撤销设备连接",isPresented:Binding(get:{revoking != nil},set:{if !$0 { revoking = nil }}),presenting:revoking) { device in
                    Button("撤销 "+device.name,role:.destructive) { Task { await revoke(device.id) } }
                    Button("取消",role:.cancel) {}
                }
        }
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

    // Never persist invitations on the device.
    private func invite() async {
        struct Invitation: Decodable { let code: String; let id: String?; let until: Double }
        guard let api = inbox.client else { return }
        issuing = true
        defer { issuing = false }
        do {
            let result = try JSONDecoder().decode(Invitation.self,from:await api.data("invitations","POST"))
            pendingID = result.id
            expires = min(Date().addingTimeInterval(300), Date(timeIntervalSince1970:result.until / 1000))
            qr = PairingPayload(littlecase:1,origin:api.device.origin.absoluteString,code:result.code).image()
            code = result.code
        } catch { inbox.report(error) }
    }

    // End local display even when a network check is still waiting for a response.
    private func expireInvitation(_ current: String) async {
        do { try await Task.sleep(for:.seconds(max(0,expires.timeIntervalSinceNow))) } catch { return }
        if code == current { code = ""; qr = nil; pendingID = nil }
    }

    // A redeemed or disabled invitation disappears on the next successful check.
    private func watchInvitation(_ current: String) async {
        struct Grants: Decodable { let pending: [String]? }
        guard let id = pendingID else { return }
        while Date() < expires {
            do { try await Task.sleep(for:.seconds(4)) } catch { return }
            guard code == current else { return }
            if let api = inbox.client,
               let data = try? await api.data("session"),
               let grants = try? JSONDecoder().decode(Grants.self,from:data),
               let pending = grants.pending, !pending.contains(id) { break }
        }
        if code == current { code = ""; qr = nil; pendingID = nil }
    }

    // Clear the view immediately if the current device is removed.
    private func revoke(_ id: String) async {
        guard let api = inbox.client else { return }
        do {
            _ = try await api.data("devices/"+id,"DELETE")
            if api.device.device.id == id { inbox.disconnect() }
            else { await inbox.refresh(force:true) }
        } catch { inbox.report(error) }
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
