import SwiftUI
import AVFoundation
import UIKit
import CoreImage
import CoreImage.CIFilterBuiltins

// Only the pairing page may consume this format. A scan never opens a link.
struct PairingPayload: Codable {
    let littlecase: Int
    let origin: String
    let code: String

    // Reject extraneous fields, encoded hosts, user info and path/query tricks before displaying the destination.
    static func parse(_ text: String) -> Self? {
        let data = Data(text.utf8)
        guard data.count <= 1024,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], object.count == 3,
              let value = try? JSONDecoder().decode(Self.self, from: data), value.littlecase == 1,
              value.code.utf8.count == 32, value.code.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              value.origin.range(of: #"\Ahttps://(?:[a-zA-Z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]{1,5})?/?\z"#, options: .regularExpression) != nil,
              let parts = URLComponents(string: value.origin),
              (1...65535).contains(parts.port ?? 443), parts.host?.isEmpty == false, parts.url != nil else { return nil }
        return value
    }

    // Generate locally and preserve sharp modules, even in dark mode.
    func image() -> UIImage? {
        guard let bytes = try? JSONEncoder().encode(self) else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = bytes
        filter.correctionLevel = "M"
        guard let qr = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 6, y: 6)),
              let cg = CIContext().createCGImage(qr, from: qr.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

struct PairingCamera: UIViewControllerRepresentable {
    let result: (String?) -> Void

    // One controller owns the preview and the capture session for the lifetime of this sheet.
    func makeUIViewController(context: Context) -> Reader {
        let reader = Reader()
        reader.result = result
        return reader
    }

    // The scanner configuration is constant for one presentation.
    func updateUIViewController(_ controller: Reader, context: Context) {}

    final class Reader: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
        var result: ((String?) -> Void)?
        private let session = AVCaptureSession()
        private let work = DispatchQueue(label: "LittleCase.PairingCamera")
        private lazy var preview = AVCaptureVideoPreviewLayer(session: session)

        // Configure the back camera after the permission prompt has completed.
        override func viewDidLoad() {
            super.viewDidLoad()
            view.backgroundColor = .black
            preview.videoGravity = .resizeAspectFill
            view.layer.addSublayer(preview)
            let output = AVCaptureMetadataOutput()
            guard let camera = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else {
                DispatchQueue.main.async { self.finish(nil) }
                return
            }
            session.addInput(input)
            guard session.canAddOutput(output) else {
                DispatchQueue.main.async { self.finish(nil) }
                return
            }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            guard output.availableMetadataObjectTypes.contains(.qr) else {
                DispatchQueue.main.async { self.finish(nil) }
                return
            }
            output.metadataObjectTypes = [.qr]
            work.async { [session] in session.startRunning() }
        }

        // Keep the preview aligned with the device orientation.
        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            preview.frame = view.bounds
            let orientation = view.window?.windowScene?.interfaceOrientation
            let angle: CGFloat = orientation == .landscapeLeft ? 180 : orientation == .landscapeRight ? 0 : 90
            if let connection = preview.connection, connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
        }

        // A cancelled sheet must release the camera and ignore queued frames.
        override func viewDidDisappear(_ animated: Bool) {
            super.viewDidDisappear(animated)
            result = nil
            work.async { [session] in session.stopRunning() }
        }

        // Accept at most one QR per presentation.
        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                            from connection: AVCaptureConnection) {
            guard let code = objects.first as? AVMetadataMachineReadableCodeObject else { return }
            finish(code.stringValue)
        }

        // Only the containing form may decide whether to use the result.
        private func finish(_ value: String?) {
            let callback = result
            result = nil
            callback?(value)
        }
    }
}
