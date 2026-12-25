import SwiftUI

// Each tab keeps its filters, draft and scroll position. Deep links use one shared detail route.
struct Home: View {
    @EnvironmentObject private var inbox: Inbox
    @AppStorage("lc.appearance") private var mode = "跟随系统"
    @AppStorage("lc.accent") private var accent = "海松"
    @State private var tab = 0

    var body: some View {
        NavigationStack(path:$inbox.path) {
            TabView(selection:$tab) {
                RoomView()
                    .tabItem { Label("room",systemImage:"ellipsis.message") }.tag(0)
                HistoryView()
                    .tabItem { Label("历史",systemImage:"clock.arrow.circlepath") }.tag(1)
                SettingsView()
                    .tabItem { Label("设置",systemImage:"gearshape") }.tag(2)
            }
            .toolbar(.hidden,for:.navigationBar)
            .navigationDestination(for:String.self) { id in
                EntryDetail(id:id).toolbar(.visible,for:.navigationBar)
            }
        }
        .preferredColorScheme(mode == "跟随系统" ? nil : (mode == "浅色" ? .light : .dark))
        .tint(RoomStyle.tint(accent))
        .roomFeedback(inbox.preview == nil ? inbox.roomNotice : "")
        .task(id:inbox.roomNotice) {
            guard !inbox.roomNotice.isEmpty else { return }
            try? await Task.sleep(for:.seconds(3))
            if !Task.isCancelled { inbox.roomNotice = "" }
        }
        .sheet(item:$inbox.preview) { selection in
            PreviewSheet(file:selection.file)
                .roomFeedback(inbox.roomNotice)
                .tint(RoomStyle.tint(accent))
        }
    }
}

// These tones are private to the mobile room and its history and settings tabs.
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

    // Keep the room's outgoing bubbles and the system tab selection consistent.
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
            if !message.isEmpty {
                Text(message).font(.subheadline).lineLimit(3).foregroundStyle(.background)
                    .padding(.vertical,10).padding(.horizontal,16).background(.primary,in:Capsule())
                    .padding(.horizontal,14).padding(.top,6).allowsHitTesting(false)
            }
        }
    }

    // Apply the system material to controls only, leaving the tab bar's own glass intact.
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

    // One local wash unifies the three screens without placing a background over the tab bar.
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

    private var visual: (String, Color) {
        let name = source.lowercased()
        if agent { return ("sparkles",.indigo) }
        if name.contains("mac") { return ("laptopcomputer",RoomStyle.adaptive(0x985620,0xf2bd7e)) }
        if name.contains("ipad") { return ("ipad",.purple) }
        if name.contains("iphone") || name.contains("手机") { return ("iphone",.accentColor) }
        return ("desktopcomputer",RoomStyle.adaptive(0x2263a6,0x99cafa))
    }

    var body: some View {
        Image(systemName:visual.0).font(.system(size:size * 0.48,weight:.medium))
            .frame(width:size,height:size).foregroundStyle(visual.1)
            .background(visual.1.opacity(0.13),in:Circle()).accessibilityHidden(true)
    }
}

struct FileBadge: View {
    let file: Attachment
    var body: some View {
        let ext = (file.name as NSString).pathExtension.uppercased()
        let tone: Color = ext == "PDF" ? .red : .accentColor
        ZStack {
            RoundedRectangle(cornerRadius:12).fill(tone.opacity(0.1))
            if ext.isEmpty || ext.count > 5 {
                Image(systemName:"doc")
            } else { Text(ext).font(.caption2.bold()).lineLimit(1).minimumScaleFactor(0.75).padding(3) }
        }.foregroundStyle(tone).frame(width:44,height:46)
    }
}
