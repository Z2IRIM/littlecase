import SwiftUI

private typealias Direction = FileTraffic.Direction

private extension FileTraffic.Direction {
    var color: Color { self == .up ? RoomStyle.tint("钴蓝") : RoomStyle.tint("海松") }
    var arrow: String { self == .up ? "arrow.up" : "arrow.down" }
    var name: String { self == .up ? "上传" : "下载" }
}

private let rateUnits = ["B/s","KB/s","MB/s","GB/s","TB/s","PB/s","EB/s"]

// Promote before rounding to 1000 and keep at most three digits, including decimals.
private func rate(_ bytes:Int64) -> (String,String) {
    guard bytes > 0 else { return ("0","KB/s") }
    let speed = Double(bytes)
    var unit = 0
    var divisor = 1.0
    while unit < rateUnits.count-1 && speed >= 999.5 * divisor {
        divisor *= 1000
        unit += 1
    }
    var scale = 1.0
    if unit > 0 && speed < 100 * divisor {
        scale = speed < 10 * divisor ? 100 : 10
    }
    let rounded = (speed / (divisor / scale)).rounded() / scale
    return (String(format:"%g",rounded),rateUnits[unit])
}

struct RateButton: View {
    @ObservedObject var traffic: FileTraffic
    var opening: ()->Void = {}
    @State private var detail = false

    var body: some View {
        TimelineView(.periodic(from:.now,by:1)) { _ in
            let latest = traffic.snapshot().latest
            Button { opening(); detail = true } label: {
                VStack(alignment:.leading,spacing:1) {
                    // Keep the same three columns when either direction is idle or changes unit.
                    ForEach(Direction.allCases,id:\.self) { dir in
                        let reading = rate(latest[dir])
                        HStack(spacing:3) {
                            Text(reading.0).monospacedDigit().fontWeight(.semibold)
                                .foregroundStyle(Color.primary).minimumScaleFactor(0.75)
                                .frame(width:28,alignment:.trailing)
                            Text(reading.1).frame(width:32,alignment:.leading)
                            Image(systemName:dir.arrow).foregroundStyle(dir.color).fontWeight(.bold)
                                .frame(width:13)
                        }.font(.system(size:11.5)).frame(height:16)
                    }
                }
                .foregroundStyle(RoomStyle.caption)
                .lineLimit(1).frame(width:93,height:44).fixedSize().contentShape(Rectangle())
            }
            .buttonStyle(RoomPress()).accessibilityLabel("传输速率")
            .accessibilityValue(Direction.allCases.map { dir in
                let value = rate(latest[dir])
                return dir.name + value.0 + " " + value.1
            }.joined(separator:"，"))
        }
        .sheet(isPresented:$detail) { RatePanel(traffic:traffic) }
    }
}

struct RatePanel: View {
    @ObservedObject var traffic: FileTraffic
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing:0) {
            HStack {
                Text("传输速率").font(.title2.bold())
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName:"xmark").font(.system(size:14,weight:.semibold))
                        .foregroundStyle(RoomStyle.caption).frame(width:33,height:33)
                        .background(Color.secondary.opacity(0.11),in:Circle())
                        .frame(width:44,height:44).contentShape(Rectangle())
                }.buttonStyle(RoomPress()).accessibilityLabel("关闭")
            }.padding(.leading,22).padding(.trailing,16).padding(.top,15)
            TimelineView(.periodic(from:.now,by:1)) { _ in
                let snapshot = traffic.snapshot()
                ScrollView {
                    VStack(alignment:.leading,spacing:16) {
                        HStack(spacing:14) {
                            reading(.up,snapshot.latest)
                            Divider()
                            reading(.down,snapshot.latest)
                        }.fixedSize(horizontal:false,vertical:true)
                        RateGraph(samples:snapshot.samples)
                        Divider()
                        Text(snapshot.jobs.isEmpty ? "暂无传输" : "正在传输 · \(snapshot.jobs.count)")
                            .font(.headline)
                        ForEach(snapshot.jobs) { job in
                            FileProgressRow(job:job)
                        }
                    }.padding(.horizontal,22).padding(.vertical,12)
                }
            }
        }
        .monospacedDigit()
        .presentationBackground(RoomStyle.tile)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        .presentationDetents([.height(525),.large])
    }

    // Fix the widths of the two columns while their readings change.
    private func reading(_ direction:Direction,_ sample:FileTraffic.Sample) -> some View {
        let value = rate(sample[direction])
        return VStack(alignment:.leading,spacing:3) {
            HStack(spacing:5) {
                Image(systemName:direction.arrow)
                Text(direction.name)
            }.font(.subheadline.weight(.medium)).foregroundStyle(direction.color)
            HStack(alignment:.firstTextBaseline,spacing:5) {
                Text(value.0).font(.system(size:30,weight:.semibold))
                Text(value.1).font(.subheadline).foregroundStyle(RoomStyle.caption)
            }.lineLimit(1).minimumScaleFactor(0.64)
        }.frame(maxWidth:.infinity,alignment:.leading)
    }
}

private struct RateGraph: View {
    let samples: [FileTraffic.Sample]

    private var peak: Int64 {
        let maxRate = samples.reduce(Int64(0)) { max($0,$1.up,$1.down) }
        let step: Int64 = maxRate > 1_000_000 ? 1_000_000 : (maxRate > 100_000 ? 100_000 : 1000)
        return ((maxRate+step-1)/step)*step
    }

    var body: some View {
        let top = peak
        let value = rate(top)
        VStack(spacing:6) {
            HStack {
                if top > 0 { Text(value.0+" "+value.1) }
                Spacer()
                Text("近 30 秒")
            }
            Canvas { context,size in
                for row in 0...3 {
                    let y = size.height * CGFloat(row) / 3
                    var grid = Path()
                    grid.move(to:CGPoint(x:0,y:y))
                    grid.addLine(to:CGPoint(x:size.width,y:y))
                    context.stroke(grid,with:.color(.secondary.opacity(0.17)),lineWidth:1)
                }
                guard top > 0 else { return }
                for dir in Direction.allCases where samples.contains(where:{ $0[dir] > 0 }) {
                    var line = Path()
                    for (index,sample) in samples.enumerated() {
                        let x = CGFloat(index)*size.width/30
                        let y = size.height * (1-CGFloat(sample[dir])/CGFloat(top))
                        let point = CGPoint(x:x,y:y)
                        if index == 0 { line.move(to:point) } else { line.addLine(to:point) }
                    }
                    if let last = line.currentPoint {
                        context.fill(Path(ellipseIn:CGRect(x:last.x-3,y:last.y-3,width:6,height:6)),with:.color(dir.color))
                    }
                    context.stroke(line,with:.color(dir.color),lineWidth:1.9)
                    line.addLine(to:CGPoint(x:size.width,y:size.height))
                    line.addLine(to:CGPoint(x:0,y:size.height))
                    line.closeSubpath()
                    context.fill(line,with:.color(dir.color.opacity(0.075)))
                }
            }.frame(height:106).accessibilityLabel("最近 30 秒上传和下载速率")
            HStack { Text("30 秒前"); Spacer(); Text("现在") }
        }.font(.caption2).foregroundStyle(RoomStyle.caption)
    }
}

private struct FileProgressRow: View {
    let job: FileTraffic.Job

    private var remaining: String {
        guard job.total > 0 else { return "" }
        guard job.total > job.bytes else { return "等待确认" }
        guard job.speed > 0 else { return "等待传输" }
        let seconds = Int(ceil(Double(job.total-job.bytes)/Double(job.speed)))
        return "约剩 " + (seconds >= 60 ? "\(seconds/60) 分 " : "") + (seconds%60 > 0 ? "\(seconds%60) 秒" : "")
    }

    var body: some View {
        let fraction = min(1,Double(job.bytes)/Double(max(1,job.total)))
        VStack(spacing:7) {
            HStack(spacing:6) {
                Image(systemName:job.direction.arrow).foregroundStyle(job.direction.color)
                    .accessibilityLabel(job.direction.name)
                Text(job.name).lineLimit(1).truncationMode(.middle)
                Spacer()
                if job.total > 0 { Text("\(Int(100*fraction))%").foregroundStyle(job.direction.color) }
            }.font(.subheadline.weight(.medium))
            ProgressView(value:job.total > 0 ? fraction : nil).progressViewStyle(.linear)
                .tint(job.direction.color)
            HStack {
                Text(ByteCountFormatter.string(fromByteCount:job.bytes,countStyle:.decimal) +
                     (job.total > 0 ? " / " + ByteCountFormatter.string(fromByteCount:job.total,countStyle:.decimal) : ""))
                Spacer()
                Text(remaining)
            }.font(.caption).foregroundStyle(RoomStyle.caption)
        }
    }
}
