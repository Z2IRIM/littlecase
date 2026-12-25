import SwiftUI

// Store only the local drawing's stable key. Names and authorization stay on the device record.
enum AnimalAvatar: String, CaseIterable {
    case cat, bunny, bear, puppy, panda, penguin

    var image: Image { Image("avatar-"+rawValue).renderingMode(.original) }
    var name: String {
        switch self {
        case .cat: return "小猫"
        case .bunny: return "小兔"
        case .bear: return "小熊"
        case .puppy: return "小狗"
        case .panda: return "熊猫"
        case .penguin: return "企鹅"
        }
    }
}

struct AvatarSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduced
    @AppStorage("lc.avatar") private var avatar = AnimalAvatar.panda
    @AppStorage("lc.avatars") private var visible = true

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns:Array(repeating:GridItem(.flexible()),count:3),spacing:23) {
                    ForEach(AnimalAvatar.allCases,id:\.self) { item in
                        option(item)
                    }
                }.padding(.top,16)
                Text(visible ? "仅在这台 iPhone 上显示。" : "room 已隐藏头像，可在“外观”中打开。")
                    .font(.footnote).foregroundStyle(.secondary)
                    .frame(maxWidth:.infinity,alignment:.leading).padding(.top,22)
            }
            .padding(.horizontal,20)
            .navigationTitle("本机头像").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
        }
        .presentationDetents([.height(365),.large])
        .sensoryFeedback(.selection,trigger:avatar)
    }

    // Apply the choice immediately, like other appearance preferences.
    private func option(_ item:AnimalAvatar) -> some View {
        let selected = item == avatar
        return Button { avatar = item } label: {
            VStack(spacing:10) {
                item.image.resizable().scaledToFit().frame(width:58,height:58)
                    .overlay {
                        Circle().inset(by:-4).stroke(Color.accentColor,lineWidth:2.5)
                            .opacity(selected ? 1 : 0)
                    }
                    .scaleEffect(selected && !reduced ? 1.06 : 1)
                HStack(spacing:3) {
                    Text(item.name)
                    if selected { Image(systemName:"checkmark").font(.caption.bold()).foregroundStyle(Color.accentColor) }
                }.font(.subheadline)
            }.frame(maxWidth:.infinity).contentShape(Rectangle())
                .animation(reduced ? nil : .snappy(duration:0.24),value:selected)
        }.buttonStyle(RoomPress()).accessibilityLabel(item.name)
            .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
