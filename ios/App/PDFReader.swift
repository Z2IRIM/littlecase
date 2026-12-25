import SwiftUI
import PDFKit

// PDFKit provides search-free local rendering, pinch, pan, text selection and page swipes.
struct PDFReader: View {
    let document: PDFDocument
    @State private var index = 0
    @State private var overview = false
    @State private var magnified = false

    var body: some View {
        VStack(spacing:12) {
            PDFCanvas(document:document,index:$index,magnified:$magnified)
                .padding(.horizontal,12)
            HStack(spacing:14) {
                HStack(spacing:0) {
                    Button { overview = true } label: {
                        Image(systemName:"square.grid.2x2").frame(width:44,height:44)
                    }.accessibilityLabel("页面缩略图")
                    Divider().frame(height:20)
                    pageKey(-1)
                    Text("\(index+1) / \(document.pageCount)").font(.subheadline.weight(.medium))
                        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                    pageKey(1)
                }.padding(.horizontal,5).roomGlass()
                Button { magnified.toggle() } label: {
                    Image(systemName:magnified ? "minus.magnifyingglass" : "plus.magnifyingglass")
                        .frame(width:46,height:46)
                }.buttonStyle(.plain).roomGlass().accessibilityLabel(magnified ? "恢复整页" : "放大页面")
            }.padding(.horizontal,10).padding(.bottom,8)
        }
        .sheet(isPresented:$overview) {
            NavigationStack {
                ScrollView {
                    LazyVGrid(columns:[GridItem(.adaptive(minimum:82,maximum:130))],spacing:12) {
                        ForEach(0..<document.pageCount,id:\.self) { position in
                            Button {
                                index = position
                                magnified = false
                                overview = false
                            } label: {
                                VStack {
                                    PageImage(page:document.page(at:position))
                                    Text(String(position+1)).font(.caption.bold())
                                }
                                .padding(7)
                                .background(Color.accentColor.opacity(position == index ? 0.15 : 0),in:RoundedRectangle(cornerRadius:14))
                            }.accessibilityLabel("第 \(position+1) 页")
                        }
                    }.padding(16)
                }.navigationTitle("全部页面").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("关闭") { overview = false } }
            }.presentationDetents([.medium,.large])
        }
    }

    // Never step outside the actual document or retain the preceding page's zoom.
    private func pageKey(_ step:Int) -> some View {
        Button { index += step; magnified = false } label: {
            Image(systemName:step < 0 ? "chevron.left" : "chevron.right").frame(width:44,height:44)
        }.buttonStyle(.plain).disabled(!(0..<document.pageCount).contains(index+step))
            .accessibilityLabel(step < 0 ? "上一页" : "下一页")
    }
}

private struct PageImage: View {
    let page: PDFPage?
    @State private var image: UIImage?
    var body: some View {
        Group {
            if let image { Image(uiImage:image).resizable().scaledToFit() }
            else { ProgressView() }
        }.frame(maxWidth:.infinity).frame(height:124)
        .task { image = page?.thumbnail(of:CGSize(width:138,height:180),for:.cropBox) }
    }
}

private struct PDFCanvas: UIViewRepresentable {
    let document: PDFDocument
    @Binding var index: Int
    @Binding var magnified: Bool

    // Listen only to the owning PDFView.
    func makeCoordinator() -> Observer { Observer(self) }

    // Page-controller mode supports horizontal swipes without adding a second toolbar.
    func makeUIView(context:Context) -> PDFView {
        let view = PDFView()
        view.displayMode = .singlePage
        view.displayDirection = .horizontal
        view.usePageViewController(true,withViewOptions:nil)
        view.backgroundColor = .clear
        view.document = document
        view.autoScales = true
        for event in [Notification.Name.PDFViewPageChanged,.PDFViewScaleChanged] {
            NotificationCenter.default.addObserver(context.coordinator,selector:#selector(Observer.changed(_:)),
                                                   name:event,object:view)
        }
        return view
    }

    // Only explicit control changes should override native pinch or swipe gestures.
    func updateUIView(_ view:PDFView,context:Context) {
        let observer = context.coordinator
        observer.reader = self
        guard observer.index != index || observer.magnified != magnified else { return }
        observer.index = index
        observer.magnified = magnified
        if let page = document.page(at:index), view.currentPage !== page { view.go(to:page) }
        view.autoScales = !magnified
        if magnified { view.scaleFactor = max(view.minScaleFactor,view.scaleFactorForSizeToFit*2) }
    }

    @MainActor final class Observer: NSObject {
        var reader: PDFCanvas
        var index = 0
        var magnified = false
        init(_ reader:PDFCanvas) { self.reader = reader }

        // Coalesce synchronous PDFKit notifications after the view's layout has settled.
        @objc func changed(_ event:Notification) {
            guard let view = event.object as? PDFView else { return }
            DispatchQueue.main.async { [weak self,weak view] in
                guard let self, let view, let page = view.currentPage, view.scaleFactorForSizeToFit > 0 else { return }
                let position = reader.document.index(for:page)
                guard position < reader.document.pageCount else { return }
                index = position
                magnified = view.scaleFactor > view.scaleFactorForSizeToFit * 1.04
                if reader.index != position { reader.index = position }
                if reader.magnified != magnified { reader.magnified = magnified }
            }
        }
    }
}
