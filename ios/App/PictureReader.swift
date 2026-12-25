import SwiftUI
import ImageIO

struct PictureReader: View {
    let image: UIImage
    let animation: URL?
    @Binding var fullscreen: Bool
    @Binding var zoom: Double
    let insets: EdgeInsets
    let hasStrip: Bool
    @State private var frame: UIImage?
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var paused = false

    var body: some View {
        ZStack {
            if !fullscreen {
                GeometryReader { proxy in
                    Image(uiImage:image).resizable().scaledToFill()
                        .frame(width:proxy.size.width,height:proxy.size.height)
                        .clipped().blur(radius:30).opacity(0.31).allowsHitTesting(false)
                }
            }
            PictureCanvas(image:frame ?? image,zoom:$zoom,fullscreen:$fullscreen,reduced:reduced)
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: zoom = min(4,zoom+0.5)
                    case .decrement: zoom = max(1,zoom-0.5)
                    @unknown default: break
                    }
                }
            if !fullscreen {
                if zoom > 1.01 {
                    VStack {
                        Button { zoom = 1 } label: {
                            Label("\(Int((zoom*100).rounded()))%",systemImage:"arrow.down.right.and.arrow.up.left")
                                .font(.footnote.weight(.medium).monospacedDigit())
                                .padding(.horizontal,16).frame(minHeight:44)
                        }.roomGlass().accessibilityLabel("恢复到适合屏幕大小")
                        Spacer()
                    }.padding(.top,insets.top+69)
                }
                if animation != nil {
                    VStack {
                        Spacer()
                        Button { paused.toggle() } label: {
                            Image(systemName:paused ? "play.fill" : "pause.fill").frame(width:46,height:46)
                        }.roomGlass().accessibilityLabel(paused ? "播放动图" : "暂停动图")
                    }.padding(.bottom,insets.bottom+(hasStrip ? 106 : 12))
                }
            }
        }.foregroundStyle(.white).buttonStyle(RoomPress())
        .onAppear { paused = reduced }
        .task(id:animation) {
            guard let animation, let frames = GIFFrames(url:animation) else { return }
            while !Task.isCancelled {
                if paused {
                    try? await Task.sleep(for:.milliseconds(120))
                    continue
                }
                guard let next = await frames.read() else { return }
                frame = next.0
                try? await Task.sleep(for:.seconds(next.1))
            }
        }
    }

}

// Decode one bounded frame at a time, preserving GIF delays without retaining the whole sequence.
private actor GIFFrames {
    let source: CGImageSource
    private var index = 0
    init?(url:URL) {
        guard let src = CGImageSourceCreateWithURL(url as CFURL,[kCGImageSourceShouldCache:false] as CFDictionary),
              CGImageSourceGetCount(src) > 1 else { return nil }
        source = src
    }

    // Advance only after a frame was successfully decoded.
    func read() -> (UIImage,Double)? {
        let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
                                       kCGImageSourceThumbnailMaxPixelSize:2048,kCGImageSourceShouldCache:false]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source,index,options as CFDictionary) else { return nil }
        let props = CGImageSourceCopyPropertiesAtIndex(source,index,nil) as? [CFString:Any]
        let gif = props?[kCGImagePropertyGIFDictionary] as? [CFString:Any]
        let seconds = gif?[kCGImagePropertyGIFUnclampedDelayTime] as? Double ?? gif?[kCGImagePropertyGIFDelayTime] as? Double ?? 0.1
        index = (index+1) % CGImageSourceGetCount(source)
        return (UIImage(cgImage:image),seconds < 0.02 ? 0.1 : min(60,seconds))
    }
}

private struct PictureCanvas: UIViewRepresentable {
    let image: UIImage
    @Binding var zoom: Double
    @Binding var fullscreen: Bool
    let reduced: Bool

    // UIKit handles native pan, pinch and double-tap around the touched point.
    func makeUIView(context:Context) -> Canvas { Canvas(self) }

    // Never reset the scroll position during playback or a room refresh.
    func updateUIView(_ view:Canvas,context:Context) {
        view.model = self
        if view.photo.image !== image { view.photo.image = image }
        if view.fit > 0, !view.isZooming, !view.animating, abs(view.zoomScale/view.fit-zoom) > 0.01 {
            view.animating = !reduced
            view.setZoomScale(zoom*view.fit,animated:!reduced)
        }
    }

    final class Canvas: UIScrollView, UIScrollViewDelegate {
        let photo: UIImageView
        var model: PictureCanvas
        var fit: CGFloat = 0
        var animating = false
        private var previous = CGSize.zero

        init(_ model:PictureCanvas) {
            self.model = model
            photo = UIImageView(image:model.image)
            super.init(frame:.zero)
            contentInsetAdjustmentBehavior = .never
            showsVerticalScrollIndicator = false
            showsHorizontalScrollIndicator = false
            addSubview(photo)
            contentSize = photo.bounds.size
            delegate = self
            let double = UITapGestureRecognizer(target:self,action:#selector(toggle(_:)))
            double.numberOfTapsRequired = 2
            let tap = UITapGestureRecognizer(target:self,action:#selector(chrome))
            tap.require(toFail:double)
            addGestureRecognizer(double)
            addGestureRecognizer(tap)
        }
        required init?(coder:NSCoder) { nil }

        // Refit on rotation and keep the selected relative scale.
        override func layoutSubviews() {
            super.layoutSubviews()
            guard previous != bounds.size, bounds.width > 0, bounds.height > 0 else { return }
            previous = bounds.size
            fit = min(bounds.width/photo.bounds.width,bounds.height/photo.bounds.height)
            minimumZoomScale = fit
            maximumZoomScale = max(4*fit,1)
            zoomScale = min(maximumZoomScale,fit*model.zoom)
            scrollViewDidZoom(self)
        }

        // Only the image pans, leaving the controls stationary.
        func viewForZooming(in scrollView:UIScrollView) -> UIView? { photo }

        // Recenter images smaller than the viewport.
        func scrollViewDidZoom(_ scrollView:UIScrollView) {
            if !isZooming { panGestureRecognizer.isEnabled = zoomScale > fit*1.01 }
            photo.center = CGPoint(x:max(contentSize.width,bounds.width)/2,y:max(contentSize.height,bounds.height)/2)
        }

        // Reflect completed native gestures in the percentage control.
        func scrollViewDidEndZooming(_ scrollView:UIScrollView,with view:UIView?,atScale scale:CGFloat) {
            animating = false
            panGestureRecognizer.isEnabled = scale > fit*1.01
            if fit > 0 { model.zoom = scale/fit }
        }

        // Toggle controls without moving the canvas.
        @objc private func chrome() { withAnimation(model.reduced ? nil : .easeOut(duration:0.18)) { model.fullscreen.toggle() } }

        // Focus the tapped detail or return to fit.
        @objc private func toggle(_ tap:UITapGestureRecognizer) {
            guard fit > 0 else { return }
            animating = !model.reduced
            if zoomScale > fit*1.01 {
                setZoomScale(fit,animated:animating)
                if model.reduced { model.zoom = 1 }
                return
            }
            let p = tap.location(in:photo), target = min(maximumZoomScale,fit*2.5)
            let w = bounds.width/target, h = bounds.height/target
            zoom(to:CGRect(x:p.x-w/2,y:p.y-h/2,width:w,height:h),animated:animating)
            if model.reduced { model.zoom = target/fit }
        }
    }
}
