import SwiftUI
import UserNotifications

struct PairDevice: View {
    @EnvironmentObject var inbox: Inbox
    @State private var address = ""
    @State private var name = "iPhone"
    @State private var code = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("连接收件箱") {
                    TextField("HTTPS 服务地址",text:$address).keyboardType(.URL).autocorrectionDisabled().textInputAutocapitalization(.never)
                    TextField("设备名称",text:$name)
                    SecureField("一次性配对码",text:$code).textContentType(.oneTimeCode)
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
        }
    }
}

struct SettingsView: View {
    @EnvironmentObject var inbox: Inbox
    @Environment(\.dismiss) var dismiss
    @State private var hours = ""
    @State private var mb = ""
    @State private var code = ""
    @State private var revoking: Device?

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
                    Button("添加设备") { Task { await invite() } }
                    if !code.isEmpty { Text(code).textSelection(.enabled).font(.system(.footnote,design:.monospaced)) }
                }
                Section("通知") {
                    Toggle("提醒所有新条目",isOn:Binding(get:{inbox.pushEnabled},set:{ value in Task { await reminders(value) } }))
                    Text("锁屏只显示有新内容。").font(.caption)
                }
            }.navigationTitle("设置")
                .toolbar { Button("完成") { dismiss() } }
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
        struct Invitation: Decodable { let code: String }
        guard let api = inbox.client else { return }
        do {
            let result = try JSONDecoder().decode(Invitation.self,from:await api.data("invitations","POST"))
            code = result.code
            try await Task.sleep(for:.seconds(300))
            if code == result.code { code = "" }
        } catch { inbox.report(error) }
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
