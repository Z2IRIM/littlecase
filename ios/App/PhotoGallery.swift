import SwiftUI

// Keep the file readers independent of photo paging. An individual photo uses the same viewer.
struct PreviewSheet: View {
    let selection: PreviewSelection

    var body: some View {
        if selection.file.isPicture && selection.file.available {
            PhotoGallery(selection:selection).preferredColorScheme(.dark)
                .presentationBackground(.clear)
        } else {
            FilePage(selection:selection,fullscreen:.constant(false),zoom:.constant(1))
        }
    }
}

private struct PhotoGallery: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduced
    @EnvironmentObject private var inbox: Inbox
    @State private var index = 0
    @State private var fullscreen = false
    @State private var zoom = 1.0
    @GestureState private var pull: CGFloat = 0
    let selection: PreviewSelection
    private var photos:[Entry] { selection.photos }

    var body: some View {
        GeometryReader { proxy in
            let safe = proxy.safeAreaInsets
            ZStack {
                Color.black.opacity(max(0.2,1-pull/350))
                Group {
                    if photos.isEmpty {
                        FilePage(selection:selection,fullscreen:$fullscreen,zoom:$zoom,insets:safe)
                    } else {
                        pages(safe)
                    }
                }
                .scaleEffect(reduced ? 1 : 1-min(0.25,pull/1350))
                .offset(y:reduced ? 0 : pull)
                .simultaneousGesture(dismissal)
            }
            .ignoresSafeArea()
            .overlay(alignment:.bottom) {
                if !photos.isEmpty {
                    filmstrip
                        .opacity(fullscreen || pull > 0 ? 0 : 1)
                        .allowsHitTesting(!fullscreen)
                        .accessibilityHidden(fullscreen)
                }
            }
        }
        .animation(reduced ? nil : .easeOut(duration:0.18),value:fullscreen)
        .statusBarHidden(fullscreen)
        .accessibilityAction(.escape) { dismiss() }
    }

    // Only the current page owns a transfer, zoom state and export actions.
    private func pages(_ safe:EdgeInsets) -> some View {
        TabView(selection:$index) {
            ForEach(photos.indices,id:\.self) { i in
                let entry = photos[i]
                ZStack {
                    if let file = entry.file {
                        if index == i {
                            FilePage(selection:PreviewSelection(file:file,entry:entry),
                                     fullscreen:$fullscreen,zoom:$zoom,insets:safe,hasStrip:true)
                        } else if let image = inbox.cache.image(file) {
                            Image(uiImage:image).resizable().scaledToFit()
                        }
                    }
                }.tag(i)
            }
        }
        .tabViewStyle(.page(indexDisplayMode:.never))
        .onChange(of:index) { _,_ in zoom = 1 }
    }

    // A downward pull dismisses at fit. Panning a magnified photo remains local to its scroll view.
    private var dismissal: some Gesture {
        DragGesture(minimumDistance:14)
            .updating($pull) { value,offset,transaction in
                guard zoom <= 1.01, value.translation.height > abs(value.translation.width)*1.35 else { return }
                transaction.animation = nil
                offset = value.translation.height
            }
            .onEnded { value in
                let dy = value.translation.height
                guard zoom <= 1.01, dy > abs(value.translation.width)*1.35,
                      dy > 92 || (dy > 32 && value.predictedEndTranslation.height > 200) else { return }
                dismiss()
            }
    }

    private var filmstrip: some View {
        VStack(spacing:7) {
            Text("\(index+1) / \(photos.count)").font(.footnote.weight(.medium).monospacedDigit())
                .shadow(radius:3).accessibilityLabel("第 \(index+1) 张，共 \(photos.count) 张")
            ScrollViewReader { reader in
                ScrollView(.horizontal,showsIndicators:false) {
                    LazyHStack(spacing:6) {
                        ForEach(photos.indices,id:\.self) { i in
                            if let file = photos[i].file { thumb(i,file).id(i) }
                        }
                    }.padding(.horizontal,14)
                }
                .scrollBounceBehavior(.basedOnSize,axes:.horizontal)
                .defaultScrollAnchor(.center)
                .onChange(of:index,initial:true) { _,page in
                    withAnimation(reduced ? nil : .snappy(duration:0.22)) {
                        reader.scrollTo(page,anchor:.center)
                    }
                }
            }.frame(height:64)
        }
        .padding(.bottom,10)
        .foregroundStyle(.white)
        .background {
            LinearGradient(colors:[.clear,.black.opacity(0.55)],startPoint:.top,endPoint:.bottom)
                .padding(.top,-30).ignoresSafeArea().allowsHitTesting(false)
        }
    }

    // The strip reuses the room cache, without downloading off-screen originals.
    private func thumb(_ i:Int,_ file:Attachment) -> some View {
        let current = index == i
        return Button {
            withAnimation(reduced ? nil : .snappy(duration:0.23)) { index = i }
        } label: {
            PictureSample(file:file,tile:current ? CGSize(width:48,height:55) : CGSize(width:37,height:48),
                          preload:!current)
                .opacity(current ? 1 : 0.8)
                .overlay {
                    if current {
                        RoundedRectangle(cornerRadius:10).inset(by:-3).stroke(.white,lineWidth:2)
                    }
                }.frame(minWidth:44,minHeight:60)
        }.buttonStyle(RoomPress()).accessibilityLabel("第 \(i+1) 张，"+file.name)
            .accessibilityAddTraits(current ? .isSelected : [])
    }
}
