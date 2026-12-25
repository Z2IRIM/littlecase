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
    let send: (String) -> Void

    func makeCoordinator() -> Menu { Menu(send) }

    // A non-scrolling text view participates in SwiftUI's document sizing.
    func makeUIView(context:Context) -> UITextView {
        let view = UITextView()
        view.font = .preferredFont(forTextStyle:.body)
        view.adjustsFontForContentSizeCategory = true
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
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
    }

    func sizeThatFits(_ proposal:ProposedViewSize,uiView:UITextView,context:Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        return uiView.sizeThatFits(CGSize(width:width,height:CGFloat.greatestFiniteMagnitude))
    }

    final class Menu: NSObject, UITextViewDelegate {
        var send: (String) -> Void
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
