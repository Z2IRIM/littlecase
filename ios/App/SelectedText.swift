import SwiftUI
import AppIntents

// Expose a text input to Shortcuts. The user supplies selected text, never a monitored clipboard.
struct SendToLittleCase: AppIntent {
    static var title: LocalizedStringResource = "Send to LittleCase"
    static var description = IntentDescription("把传入的文字发送到已配对的 LittleCase 剪贴板。")
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
    @Parameter(title:"文字") var text: String

    // Shortcuts receives success only after the server acknowledges this exact transfer.
    func perform() async throws -> some IntentResult {
        guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { throw Message("请选择文字") }
        let api = API(device:try Connection.current())
        try await api.send(text,op:UUID().uuidString.lowercased())
        return .result()
    }
}

// Limit the custom edit command to LittleCase text views. Preserve system Copy and Share.
struct SelectedText: UIViewRepresentable {
    let text: String
    var reader: ReaderOptions? = nil
    let send: (String) -> Void

    struct ReaderOptions {
        let size: CGFloat
        let mono: Bool
        let wrap: Bool
        let selectAll: Int
    }

    func makeCoordinator() -> Menu { Menu(send) }

    // A non-scrolling text view participates in SwiftUI's document sizing.
    func makeUIView(context:Context) -> UITextView {
        let view = UITextView()
        view.font = .preferredFont(forTextStyle:.body)
        view.adjustsFontForContentSizeCategory = true
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = reader != nil
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.delegate = context.coordinator
        view.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
        return view
    }

    // Leave the user's current selection intact while the inbox refreshes.
    func updateUIView(_ view:UITextView,context:Context) {
        if view.text != text { view.text = text }
        context.coordinator.send = send
        if let reader {
            let font = reader.mono ? UIFont.monospacedSystemFont(ofSize:reader.size,weight:.regular)
                                   : UIFont.systemFont(ofSize:reader.size)
            if view.font != font { view.font = font }
            if context.coordinator.wrapping != reader.wrap {
                context.coordinator.wrapping = reader.wrap
                view.textContainer.widthTracksTextView = reader.wrap
                view.textContainer.size = CGSize(width:reader.wrap ? max(1,view.bounds.width) : 1_000_000,
                                                 height:CGFloat.greatestFiniteMagnitude)
                view.alwaysBounceHorizontal = !reader.wrap
                view.setNeedsLayout()
            }
            if reader.selectAll != context.coordinator.selectionRequest {
                context.coordinator.selectionRequest = reader.selectAll
                DispatchQueue.main.async { [weak view] in
                    guard let view, !view.text.isEmpty else { return }
                    view.becomeFirstResponder()
                    view.selectAll(nil)
                    if let range = view.selectedTextRange {
                        let rect = view.firstRect(for:range).intersection(view.bounds)
                        let location = rect.isNull ? CGPoint(x:view.bounds.midX,y:view.bounds.midY)
                                                   : CGPoint(x:rect.midX,y:rect.maxY)
                        let menu = view.interactions.compactMap { $0 as? UIEditMenuInteraction }.first
                        menu?.presentEditMenu(with:UIEditMenuConfiguration(identifier:nil,sourcePoint:location))
                    }
                }
            }
        }
    }

    // Embedded messages expand to fit while a full document owns its scrolling.
    func sizeThatFits(_ proposal:ProposedViewSize,uiView:UITextView,context:Context) -> CGSize? {
        guard reader == nil, let width = proposal.width else { return nil }
        return uiView.sizeThatFits(CGSize(width:width,height:CGFloat.greatestFiniteMagnitude))
    }

    final class Menu: NSObject, UITextViewDelegate {
        var send: (String) -> Void
        var wrapping: Bool?
        var selectionRequest = 0
        init(_ send:@escaping (String) -> Void) { self.send = send }

        // UIKit supplies UTF-16 ranges. Never send surrounding text or an empty selection.
        private func actions(_ text:String, _ ranges:[NSRange], _ suggested:[UIMenuElement]) -> UIMenu? {
            let parts = ranges.compactMap { range -> String? in
                guard let span = Range(range,in:text) else { return nil }
                return String(text[span])
            }
            let selected = parts.joined(separator:"\n")
            guard parts.count == ranges.count, !selected.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { return nil }
            let action = UIAction(title:"Send to LittleCase") { [weak self] _ in self?.send(selected) }
            return UIMenu(children:[action]+suggested)
        }

        // Older systems supply a single range, newer UIKit versions can pass several.
        func textView(_ textView:UITextView,editMenuForTextIn range:NSRange,
                      suggestedActions:[UIMenuElement]) -> UIMenu? {
            actions(textView.text,[range],suggestedActions)
        }

        func textView(_ textView:UITextView,editMenuForTextInRanges ranges:[NSValue],
                      suggestedActions:[UIMenuElement]) -> UIMenu? {
            actions(textView.text,ranges.map(\.rangeValue),suggestedActions)
        }
    }
}

struct TextReader: View {
    @EnvironmentObject private var inbox: Inbox
    let text: String
    let ext: String
    @AppStorage("lc.accent") private var accent = "海松"
    @State private var change = 0
    @State private var wrap = true
    @State private var selectionRequest = 0

    private var size: Int { (ext == "txt" ? 17 : 14) + change }

    var body: some View {
        VStack(spacing:12) {
            SelectedText(text:text,reader:.init(size:CGFloat(size),mono:ext != "txt",wrap:wrap,selectAll:selectionRequest)) {
                selection in Task { await inbox.sendSelection(selection) }
            }
            .frame(maxWidth:.infinity,maxHeight:.infinity)
            .padding(.horizontal,18).padding(.vertical,12).background(RoomStyle.tile)
            HStack(spacing:0) {
                sizeButton(-1)
                sizeButton(1)
                Divider().frame(height:20)
                Button { wrap.toggle() } label: {
                    Image(systemName:"return").frame(width:48,height:44)
                }.foregroundStyle(wrap ? RoomStyle.tint(accent) : Color.secondary)
                    .accessibilityLabel("自动换行").accessibilityValue(wrap ? "开" : "关")
                Divider().frame(height:20)
                Button("全选") { selectionRequest += 1 }.frame(width:64,height:44)
            }.font(.subheadline.bold()).padding(.horizontal,6).roomGlass().padding(.bottom,8)
        }.onAppear { wrap = !["csv","tsv"].contains(ext) }
    }

    // Adjust this preview without changing the room font.
    private func sizeButton(_ delta:Int) -> some View {
        Button { change += delta } label: {
            Text("A").font(.system(size:delta > 0 ? 21 : 15,weight:.semibold)).frame(width:44,height:44)
        }.buttonStyle(.plain).disabled(!(12...23).contains(size+delta))
        .accessibilityLabel(delta > 0 ? "增大字号" : "缩小字号")
    }
}
