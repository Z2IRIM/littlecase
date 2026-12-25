import UIKit
import UniformTypeIdentifiers

@MainActor final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let send = UIButton(type:.system)
    private var job: Task<Void,Never>?
    private var providers: [NSItemProvider] = []
    private var finished = 0
    private var operation = UUID().uuidString.lowercased()

    // The extension waits for explicit submission, including when launched from Photos or Safari.
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        label.numberOfLines = 0
        label.text = "发送到 LittleCase · \(providers.count) 项"
        label.font = .preferredFont(forTextStyle:.headline)
        send.configuration = .filled()
        send.setTitle("Send to LittleCase",for:.normal)
        send.isEnabled = !providers.isEmpty
        send.addTarget(self,action:#selector(submit),for:.touchUpInside)
        let cancel = UIButton(type:.system)
        cancel.setTitle("取消",for:.normal)
        cancel.addTarget(self,action:#selector(stop),for:.touchUpInside)
        let stack = UIStackView(arrangedSubviews:[label,send,cancel])
        stack.axis = .vertical
        stack.spacing = 20
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.leadingAnchor,constant:24),
            stack.trailingAnchor.constraint(equalTo:view.safeAreaLayoutGuide.trailingAnchor,constant:-24),
            stack.centerYAnchor.constraint(equalTo:view.safeAreaLayoutGuide.centerYAnchor),
            send.heightAnchor.constraint(greaterThanOrEqualToConstant:44)
        ])
    }

    // Retrying continues with the incomplete item and its original operation identifier.
    @objc private func submit() {
        send.isEnabled = false
        job = Task {
            do {
                let api = API(device:try Connection.current())
                while finished < providers.count {
                    try Task.checkCancellation()
                    label.text = "正在发送 \(finished + 1) / \(providers.count)"
                    try await transfer(providers[finished],api)
                    finished += 1
                    operation = UUID().uuidString.lowercased()
                }
                try Task.checkCancellation()
                extensionContext?.completeRequest(returningItems:nil)
            } catch {
                guard !Task.isCancelled else { return }
                label.text = "已发送 \(finished) 项。\n"+((error as? Message)?.errorDescription ?? "传输未完成，请检查连接。")
                send.setTitle("重试",for:.normal)
                send.isEnabled = true
            }
        }
    }

    // Cancellation never reports successful completion to the host.
    @objc private func stop() {
        job?.cancel()
        extensionContext?.cancelRequest(withError:CocoaError(.userCancelled))
    }

    // Copy file representations during the callback, before the provider reclaims its temporary URL.
    private func transfer(_ item: NSItemProvider,_ api: API) async throws {
        if item.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !item.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            let url: URL = try await withCheckedThrowingContinuation { continuation in
                item.loadObject(ofClass:NSURL.self) { value,_ in
                    if let url = value as? URL, ["https","http"].contains(url.scheme ?? "") { continuation.resume(returning:url) }
                    else { continuation.resume(throwing:Message("未取得网页地址")) }
                }
            }
            try await api.send(url.absoluteString,op:operation)
            return
        }
        if item.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) &&
            !item.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) && item.suggestedName == nil {
            let text: String = try await withCheckedThrowingContinuation { continuation in
                item.loadObject(ofClass:NSString.self) { object,_ in
                    if let s = object as? String { continuation.resume(returning:s) }
                    else { continuation.resume(throwing:Message("未取得文字")) }
                }
            }
            try await api.send(text,op:operation)
            return
        }
        guard let type = item.registeredTypeIdentifiers.first(where:{ $0 != UTType.fileURL.identifier }) ?? item.registeredTypeIdentifiers.first else {
            throw Message("未取得文件类型")
        }
        let (tmp,name): (URL,String) = try await withCheckedThrowingContinuation { continuation in
            item.loadFileRepresentation(forTypeIdentifier:type) { url,_ in
                guard let url else { continuation.resume(throwing:Message("原件不可用")); return }
                let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                do {
                    try FileManager.default.copyItem(at:url,to:tmp)
                    continuation.resume(returning:(tmp,url.lastPathComponent))
                } catch { continuation.resume(throwing:error) }
            }
        }
        defer { try? FileManager.default.removeItem(at:tmp) }
        try Task.checkCancellation()
        try await api.send(file:tmp,name:name,op:operation)
    }
}
