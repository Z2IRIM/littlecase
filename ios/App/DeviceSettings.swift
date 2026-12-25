import SwiftUI

struct DeviceSettings: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.dismiss) private var dismiss
    let startInviting: Bool
    @State private var asked = false
    @State private var confirming = false
    @State private var code = ""
    @State private var revoking: Device?
    @State private var qr: UIImage?
    @State private var issuing = false
    @State private var pendingID: String?
    @State private var expires = Date.distantPast

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:18) {
                    if !inbox.error.isEmpty { Text(inbox.error).foregroundStyle(.red) }
                    if !code.isEmpty {
                        invitation
                    } else {
                        Button {
                            Task { await invite() }
                        } label: {
                            Label(issuing ? "正在生成…" : "生成配对码",systemImage:"qrcode")
                                .font(.headline).frame(maxWidth:.infinity,minHeight:38)
                        }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).disabled(issuing)
                    }
                    ForEach(inbox.session?.devices ?? []) { device in
                        HStack(spacing:12) {
                            DeviceAvatar(source:device.name,local:device.id == inbox.session?.id)
                            VStack(alignment:.leading,spacing:4) {
                                Text(device.name).font(.headline)
                                Text((device.id == inbox.session?.id ? "当前设备" : "已配对")+suffix(device))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("撤销",role:.destructive) { revoking = device }.frame(minHeight:44)
                        }.padding(.horizontal,14).padding(.vertical,8)
                            .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:19))
                    }
                }.padding(18)
            }
            .roomBackground().navigationTitle("已配对设备").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
            .task {
                guard startInviting, !asked else { return }
                asked = true
                await invite()
            }
            .task(id:code) { if !code.isEmpty { await watchInvitation(code) } }
            .task(id:code) { if !code.isEmpty { await expireInvitation(code) } }
            .confirmationDialog("撤销设备连接",isPresented:Binding(get:{revoking != nil},set:{if !$0 { revoking = nil }}),presenting:revoking) { device in
                Button("撤销 "+device.name+suffix(device),role:.destructive) { Task { await revoke(device.id) } }
                Button("取消",role:.cancel) {}
            }
        }
    }

    // Disambiguate the device in both the list and the final revocation action.
    private func suffix(_ device:Device) -> String {
        let duplicate = inbox.session?.devices.contains { $0.name == device.name && $0.id != device.id } == true
        return duplicate ? " · "+device.id.prefix(5).uppercased() : ""
    }

    private var invitation: some View {
        VStack(spacing:12) {
            if let qr {
                Image(uiImage:qr).interpolation(.none).resizable().scaledToFit()
                    .frame(width:184,height:184).padding(18).background(.white,in:RoundedRectangle(cornerRadius:18))
                    .accessibilityLabel("配对二维码")
            }
            Text(expires,style:.timer).font(.headline.monospacedDigit())
            Text("在新设备上扫码，或输入一次性配对码").font(.caption)
            Text(code).textSelection(.enabled).font(.system(.footnote,design:.monospaced)).minimumScaleFactor(0.75)
            HStack {
                Button("复制配对信息") {
                    guard Date() < expires, let origin = inbox.client?.device.origin,
                          let data = try? JSONSerialization.data(withJSONObject:["littlecase":1,"origin":origin.absoluteString,"code":code]),
                          let value = String(data:data,encoding:.utf8) else { return }
                    UIPasteboard.general.setItems([["public.utf8-plain-text":value]],options:[.expirationDate:expires])
                }.frame(minHeight:44)
                Spacer()
                if pendingID != nil {
                    Button("作废",role:.destructive) { confirming = true }
                        .frame(minHeight:44)
                        .confirmationDialog("二维码和文字码将同时失效",isPresented:$confirming,titleVisibility:.visible) {
                            Button("确认作废",role:.destructive) { Task { await cancelInvite() } }
                        }
                }
            }
        }.padding(16).frame(maxWidth:.infinity).background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:23))
    }

    // Cancelling the exact unredeemed invitation leaves every paired device intact.
    private func cancelInvite() async {
        guard let api = inbox.client, let id = pendingID, id.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil else { return }
        do {
            _ = try await api.data("invitations/"+id,"DELETE")
            if pendingID == id { code = ""; qr = nil; pendingID = nil }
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
        guard let api = inbox.client, UUID(uuidString:id) != nil else { return }
        do {
            _ = try await api.data("devices/"+id,"DELETE")
            if api.device.device.id == id { inbox.disconnect() }
            else { await inbox.refresh(force:true) }
        } catch { inbox.report(error) }
    }

}
