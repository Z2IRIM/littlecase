import SwiftUI

private enum RoomPage: String, CaseIterable {
    case room, history = "历史", settings = "设置"

    var symbol: String {
        switch self {
        case .room: return "ellipsis.message"
        case .history: return "clock.arrow.circlepath"
        case .settings: return "gearshape"
        }
    }
}

private struct TitleBounds: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil

    // Keep the menu attached to the full title button even with a leading back action.
    static func reduce(value:inout Anchor<CGRect>?,nextValue:()->Anchor<CGRect>?) {
        value = nextValue() ?? value
    }
}

// Keep each visited screen mounted so the room's draft and reading position survive navigation.
struct Home: View {
    @EnvironmentObject private var inbox: Inbox
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @AppStorage("lc.accent") private var accent = "海松"
    @State private var page = RoomPage.room
    @State private var visited: Set<RoomPage> = [.room]
    @State private var devices = false
    @State private var choosing = false
    @Environment(\.scenePhase) private var phase
    @AppStorage("lc.automaticUpdates") private var automatic = true
    @StateObject private var updates = AppUpdates()

    var body: some View {
        NavigationStack(path:$inbox.path) {
            VStack(spacing:0) {
                header
                ZStack {
                    RoomView(active:page == .room && !choosing).pageVisible(page == .room)
                    if visited.contains(.history) {
                        HistoryView().pageVisible(page == .history)
                    }
                    if visited.contains(.settings) {
                        SettingsView().pageVisible(page == .settings)
                    }
                }.animation(reduced ? nil : .easeOut(duration:0.18),value:page)
                    .accessibilityHidden(choosing)
            }
            .roomBackground()
            .overlayPreferenceValue(TitleBounds.self) { anchor in
                if let anchor, choosing {
                    GeometryReader { proxy in
                        let title = proxy[anchor]
                        ZStack(alignment:.topLeading) {
                            Color.black.opacity(0.17).ignoresSafeArea(edges:.bottom)
                                .onTapGesture { choosing = false }
                                .accessibilityHidden(true)
                            navigationMenu
                                .offset(x:min(title.minX,max(0,proxy.size.width-219)))
                        }
                        .padding(.top,title.maxY+5)
                    }
                    .transition(.opacity)
                }
            }
            .animation(reduced ? nil : .snappy(duration:0.22),value:choosing)
            .onChange(of:inbox.path) { _,_ in choosing = false }
            .toolbar(.hidden,for:.navigationBar)
            .navigationDestination(for:String.self) { id in
                EntryDetail(id:id).toolbar(.visible,for:.navigationBar)
            }
        }
        .environmentObject(updates)
        .onChange(of:[phase == .active,inbox.session != nil,automatic],initial:true) { _,_ in
            if phase == .active { updates.foreground(inbox,automatic:automatic) }
        }
        .onDisappear { updates.reset() }
        .preferredColorScheme(mode == "跟随系统" ? nil : (mode == "浅色" ? .light : .dark))
        .tint(RoomStyle.tint(accent))
        .roomFeedback(inbox.preview == nil ? inbox.roomNotice : "")
        .task(id:inbox.roomNotice) {
            guard !inbox.roomNotice.isEmpty else { return }
            try? await Task.sleep(for:.seconds(3))
            if !Task.isCancelled { inbox.roomNotice = "" }
        }
        .sheet(isPresented:$devices) { DeviceSettings(startInviting:false) }
        .sheet(item:$inbox.download) { selection in
            DirectDownload(file:selection.file)
                .presentationBackground(RoomStyle.tile)
                .presentationDetents([.height(245),.medium])
                .tint(RoomStyle.tint(accent))
        }
        .fullScreenCover(item:$inbox.preview) { selection in
            PreviewSheet(selection:selection)
                .tint(RoomStyle.tint(accent))
        }
    }

    // Page changes leave editing without submitting a draft or changing the search.
    private func show(_ target:RoomPage) {
        choosing = false
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder),to:nil,from:nil,for:nil)
        visited.insert(target)
        page = target
    }

    private var navigationMenu: some View {
        VStack(spacing:3) {
            ForEach(RoomPage.allCases,id:\.self) { target in
                let selected = target == page
                Button { show(target) } label: {
                    HStack(spacing:13) {
                        Image(systemName:target.symbol).frame(width:20).foregroundStyle(Color.accentColor)
                        Text(target.rawValue).fontWeight(selected ? .semibold : .medium)
                        if target == .settings && updates.badge {
                            Circle().fill(Color.accentColor).frame(width:7,height:7)
                                .accessibilityLabel("有新版本")
                        }
                        Spacer(minLength:0)
                        if selected { Image(systemName:"checkmark").font(.subheadline.bold()) }
                    }
                    .font(.system(size:16))
                    .foregroundStyle(selected ? Color.accentColor : Color.primary)
                    .padding(.horizontal,13).frame(minHeight:46)
                    .background(Color.accentColor.opacity(selected ? 0.13 : 0),in:RoundedRectangle(cornerRadius:15))
                    .contentShape(Rectangle())
                }.buttonStyle(RoomPress()).accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(7).frame(width:203)
        .background(RoomStyle.tile,in:RoundedRectangle(cornerRadius:21))
        .shadow(color:.black.opacity(0.2),radius:18,y:10)
        .accessibilityAction(.escape) { choosing = false }
        .transition(reduced ? .identity : .scale(scale:0.92,anchor:.topLeading).combined(with:.opacity))
    }

    private var header: some View {
        HStack(spacing:9) {
            if page != .room {
                Button { show(.room) } label: {
                    HStack(spacing:4) { Image(systemName:"chevron.left"); Text("room") }
                        .font(.body.weight(.medium)).frame(minHeight:44)
                }.buttonStyle(RoomPress()).accessibilityLabel("返回 room")
            }
            Button {
                choosing.toggle()
            } label: {
                HStack(spacing:9) {
                    Text(page.rawValue).font(.system(size:page == .room ? 36 : 30,weight:.bold))
                        .tracking(page == .room ? -1.4 : -0.8)
                        .alignmentGuide(VerticalAlignment.center) { size in
                            let font = UIFont.boldSystemFont(ofSize:page == .room ? 36 : 30)
                            return size[.firstTextBaseline] - (page == .room ? font.xHeight : font.capHeight)/2
                        }
                    Image(systemName:"chevron.down").font(.system(size:14,weight:.bold))
                        .foregroundStyle(choosing ? Color.accentColor : RoomStyle.caption)
                        .rotationEffect(.degrees(choosing ? 180 : 0))
                }.fixedSize().frame(minHeight:48).contentShape(Rectangle())
            }.buttonStyle(RoomPress()).accessibilityLabel(page.rawValue+"，切换页面")
                .accessibilityValue(choosing ? "已展开" : "已收起")
                .anchorPreference(key:TitleBounds.self,value:.bounds) { $0 }
            Spacer(minLength:0)
            if let api = inbox.client {
                RateButton(traffic:api.traffic) { choosing = false }
            }
            if page == .room {
                Divider().frame(height:23)
                Button { choosing = false; devices = true } label: {
                    HStack(spacing:5) {
                        Circle().fill(inbox.error.isEmpty && inbox.session != nil ? Color.mint : Color.orange)
                            .frame(width:7,height:7)
                        ViewThatFits(in:.horizontal) {
                            HStack(spacing:5) {
                                Text("\(inbox.session?.devices.count ?? 0) 台设备")
                                Image(systemName:"chevron.right").font(.caption2)
                            }.fixedSize()
                            Image(systemName:"desktopcomputer").frame(width:30)
                        }
                    }.foregroundStyle(RoomStyle.caption).font(.system(size:13)).frame(minHeight:44)
                }.buttonStyle(RoomPress()).accessibilityLabel("已配对设备")
                    .accessibilityValue("\(inbox.session?.devices.count ?? 0) 台")
            }
        }.padding(.horizontal,19).padding(.top,7).padding(.bottom,5)
    }
}

// Keep chat actions tactile without animating the size or position of neighboring rows.
struct RoomPress: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduced

    // Retain opacity feedback when system motion effects are disabled.
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduced ? 0.965 : 1)
            .animation(reduced ? nil : .snappy(duration:0.18),value:configuration.isPressed)
    }
}

private extension View {
    // Hidden pages must not intercept gestures or expose VoiceOver elements.
    func pageVisible(_ visible:Bool) -> some View {
        opacity(visible ? 1 : 0).allowsHitTesting(visible).accessibilityHidden(!visible)
    }
}

// These tones are private to the mobile room and its history and settings pages.
enum RoomStyle {
    static let tones = ["海松","钴蓝","鸢尾","岩灰"]
    static let surface = adaptive(0xf6f8f9,0x10141a)
    static let tile = adaptive(0xffffff,0x21272f)
    static let onTint = adaptive(0xffffff,0x07302d)
    static let caption = adaptive(0x556370,0xb2bdc8)

    // Resolve both variants against the actual presentation, including a local scheme override.
    static func adaptive(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor:UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red:CGFloat((value >> 16) & 255)/255,green:CGFloat((value >> 8) & 255)/255,
                           blue:CGFloat(value & 255)/255,alpha:1)
        })
    }

    // Keep the room's outgoing bubbles and the action buttons consistent.
    static func tint(_ key: String) -> Color {
        switch key {
        case "钴蓝": return adaptive(0x2057cb,0x91bbff)
        case "鸢尾": return adaptive(0x6745b5,0xbcaaff)
        case "岩灰": return adaptive(0x374454,0xc2cfde)
        default: return adaptive(0x00776d,0x73dfcb)
        }
    }
}

extension View {
    // Keep operation feedback visible over the active navigation destination or file preview.
    func roomFeedback(_ message:String) -> some View {
        overlay(alignment:.top) {
            Text(message).font(.subheadline).lineLimit(3).foregroundStyle(.background)
                .padding(.vertical,10).padding(.horizontal,16).background(.primary,in:Capsule())
                .padding(.horizontal,14).padding(.top,6).allowsHitTesting(false)
                .opacity(message.isEmpty ? 0 : 1).accessibilityHidden(message.isEmpty)
                .animation(.easeOut(duration:0.16),value:message.isEmpty)
        }
    }

    // Use interactive system glass when available and the same capsule on older systems.
    @ViewBuilder func roomGlass() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular.interactive(),in:.capsule)
        } else {
            self.background(.regularMaterial,in:Capsule())
        }
        #else
        self.background(.regularMaterial,in:Capsule())
        #endif
    }

    // One local wash unifies the three screens behind the controls.
    func roomBackground() -> some View {
        background {
            ZStack {
                RoomStyle.surface
                RadialGradient(colors:[Color.accentColor.opacity(0.10),.clear],center:.bottomTrailing,
                               startRadius:0,endRadius:350)
            }.ignoresSafeArea()
        }
    }
}

struct DeviceAvatar: View {
    let source: String
    var agent = false
    var size: CGFloat = 35
    var local = false
    @AppStorage("lc.avatar") private var avatar = AnimalAvatar.panda

    private var visual: (String, Color) {
        let name = source.lowercased()
        if agent { return ("sparkles",.indigo) }
        if name.contains("mac") { return ("laptopcomputer",RoomStyle.adaptive(0x985620,0xf2bd7e)) }
        if name.contains("ipad") { return ("ipad",.purple) }
        if name.contains("iphone") || name.contains("手机") { return ("iphone",.accentColor) }
        return ("desktopcomputer",RoomStyle.adaptive(0x2263a6,0x99cafa))
    }

    var body: some View {
        Group {
            if local && !agent {
                avatar.image.resizable().scaledToFit()
            } else {
                Image(systemName:visual.0).font(.system(size:size * 0.48,weight:.medium))
                    .frame(width:size,height:size).foregroundStyle(visual.1)
                    .background(visual.1.opacity(0.13),in:Circle())
            }
        }.frame(width:size,height:size).accessibilityHidden(true)
    }
}

struct FileBadge: View {
    let file: Attachment

    // Use the same type colors on a message card and its history row.
    private func badgeColor(_ ext:String) -> Color {
        switch ext {
        case "PDF","PPT","PPTX","KEY": return .red
        case "XLS","XLSX","CSV","NUMBERS","GIF": return .teal
        case "ZIP","RAR","7Z": return RoomStyle.adaptive(0x975112,0xf4bb70)
        case "MP3","M4A","WAV","AAC","MP4","MOV","M4V": return .purple
        case "TXT","MD","DOC","DOCX","PAGES","JSON": return .blue
        default: return .accentColor
        }
    }

    var body: some View {
        let ext = (file.name as NSString).pathExtension.uppercased()
        let tone: Color = badgeColor(ext)
        ZStack {
            RoundedRectangle(cornerRadius:12).fill(tone.opacity(0.1))
            if ext.isEmpty || ext.count > 5 {
                Image(systemName:"doc")
            } else { Text(ext).font(.caption2.bold()).lineLimit(1).minimumScaleFactor(0.75).padding(3) }
        }.foregroundStyle(tone).frame(width:44,height:46)
    }
}
