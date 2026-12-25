import SwiftUI
import AVFoundation

// Local playback owns a single AVPlayer and releases it when the preview closes.
struct MediaReader: View {
    @AppStorage("lc.accent") private var accent = "海松"
    let asset: AVURLAsset
    private var url: URL { asset.url }
    let video: Bool
    let failed: () -> Void
    @State private var player = AVPlayer()
    @State private var duration = 0.0
    @State private var position = 0.0
    @State private var dragging = false
    @State private var playing = false
    @State private var peaks: [Float] = []

    var body: some View {
        VStack(spacing:12) {
            Spacer(minLength:0)
            if video {
                MovieSurface(player:player).aspectRatio(16/9,contentMode:.fit)
            } else {
                Image(systemName:"waveform").font(.system(size:72,weight:.medium)).foregroundStyle(RoomStyle.tint(accent))
                    .frame(width:155,height:155)
                    .background(RoomStyle.tint(accent).opacity(0.15),in:RoundedRectangle(cornerRadius:44))
                Text(url.deletingPathExtension().lastPathComponent).font(.title2.bold()).lineLimit(2)
                    .multilineTextAlignment(.center).padding(.horizontal)
                Text(url.pathExtension.uppercased()+" · "+clock(duration)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength:0)
            VStack(spacing:7) {
                if duration > 0 {
                    scrubber
                    HStack {
                        Text(clock(position))
                        Spacer()
                        Text(clock(duration))
                    }.font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                } else { ProgressView() }
                HStack(spacing:24) {
                    skip(-10)
                    Button { toggle() } label: {
                        Image(systemName:playing ? "pause.fill" : "play.fill").font(.title)
                            .foregroundStyle(video ? Color.black : RoomStyle.onTint)
                            .frame(width:64,height:64).background(video ? Color.white : RoomStyle.tint(accent),in:Circle())
                    }.accessibilityLabel(playing ? "暂停" : "播放")
                    skip(10)
                }.buttonStyle(.plain).disabled(duration <= 0).padding(.top,16)
            }.padding(.horizontal,25).padding(.bottom,video ? 28 : 50)
        }
        .task(id:url) { await prepare() }
        .task(id:url) {
            guard !video else { return }
            peaks = await Self.waveform(url)
        }
        .onDisappear { player.pause(); player.replaceCurrentItem(with:nil) }
    }

    @ViewBuilder private var scrubber: some View {
        let slider = Slider(value:$position,in:0...max(0.01,duration)) { active in
            if !active { seek(position) }
            dragging = active
        }.accessibilityLabel("播放进度").accessibilityValue(clock(position))
        if video || peaks.isEmpty { slider }
        else {
            ZStack {
                GeometryReader { proxy in
                    HStack(alignment:.center,spacing:2) {
                        ForEach(peaks.indices,id:\.self) { n in
                            Capsule().fill(Double(n)/Double(peaks.count) < position/duration ? RoomStyle.tint(accent) : Color.secondary.opacity(0.3))
                                .frame(height:5+CGFloat(peaks[n])*48)
                        }
                    }.frame(maxHeight:.infinity)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance:0).onChanged { value in
                        dragging = true
                        position = duration*min(1,max(0,value.location.x/proxy.size.width))
                    }.onEnded { _ in seek(position); dragging = false })
                }.frame(height:58)
            }.accessibilityRepresentation { slider }
        }
    }

    // Decode short samples at spaced intervals instead of loading an entire recording.
    private nonisolated static func waveform(_ url:URL) async -> [Float] {
        guard let audio = try? AVAudioFile(forReading:url), audio.length > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat:audio.processingFormat,frameCapacity:2048) else { return [] }
        var values: [Float] = []
        for index in 0..<60 {
            if Task.isCancelled { return [] }
            audio.framePosition = audio.length * Int64(index) / 60
            do { try audio.read(into:buffer,frameCount:2048) } catch { return [] }
            guard let data = buffer.floatChannelData?[0] else { return [] }
            let samples = UnsafeBufferPointer(start:data,count:Int(buffer.frameLength))
            let energy = samples.reduce(Float(0)) { $0 + $1 * $1 }
            values.append(sqrt(energy/Float(max(1,samples.count))))
        }
        let peak = max(values.max() ?? 0,0.001)
        return values.map { $0/peak }
    }

    // Bring transport state in sync with playback, end-of-file and interruptions.
    private func prepare() async {
        let item = AVPlayerItem(asset:asset)
        player.replaceCurrentItem(with:item)
        while !Task.isCancelled {
            if item.status == .failed { failed(); return }
            let length = item.duration.seconds
            if item.status == .readyToPlay {
                guard length.isFinite, length > 0 else { failed(); return }
                duration = length
                let time = player.currentTime().seconds
                if !dragging, time.isFinite { position = min(length,max(0,time)) }
                playing = player.timeControlStatus != .paused
            }
            try? await Task.sleep(for:.milliseconds(160))
        }
    }

    // Restart a completed file only when the user presses play.
    private func toggle() {
        if player.timeControlStatus == .paused {
            if position >= duration-0.05 { seek(0) }
            player.play()
        } else { player.pause() }
    }

    // Clamp both scrub and skip gestures to the current file.
    private func seek(_ seconds:Double) {
        position = min(duration,max(0,seconds))
        player.seek(to:CMTime(seconds:position,preferredTimescale:600),toleranceBefore:.zero,toleranceAfter:.zero)
    }

    // Seek ten seconds without changing the play state.
    private func skip(_ step:Double) -> some View {
        Button { seek(position+step) } label: {
            Image(systemName:step < 0 ? "gobackward.10" : "goforward.10").font(.title2).frame(width:48,height:48)
        }.accessibilityLabel(step < 0 ? "后退十秒" : "前进十秒")
    }

    // Format elapsed and total playback time consistently.
    private func clock(_ seconds:Double) -> String {
        String(format:"%02d:%02d",Int(seconds)/60,Int(seconds)%60)
    }
}

private struct MovieSurface: UIViewRepresentable {
    final class Screen: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
    }
    let player: AVPlayer

    // Avoid a second native transport bar on top of the preview's own controls.
    func makeUIView(context:Context) -> Screen {
        let view = Screen()
        (view.layer as? AVPlayerLayer)?.player = player
        return view
    }

    // Keep the same player for the lifetime of this presentation.
    func updateUIView(_ view:Screen,context:Context) {}
}
