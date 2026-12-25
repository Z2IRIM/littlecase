"""Generate a reproducible Xcode project with no outside package dependencies."""
import json
import plistlib
from pathlib import Path

IOS = Path(__file__).resolve().parents[1]/"ios"
APP = "LittleCase"
TARGETS = {APP:"App", "LittleCaseShare":"Share", "LittleCaseRecent":"Widget"}
PROJECT = IOS/"LittleCase.xcodeproj"
OBJECTS = {}
KEYS = {}


def ref(name):
    """Allocate stable object keys in deterministic generation order."""
    if name not in KEYS:
        KEYS[name] = f"{len(KEYS)+1:024X}"
    return KEYS[name]


def obj(key_name, isa, **fields):
    """Create a single named project object and return its key."""
    key = ref(key_name)
    assert key not in OBJECTS
    OBJECTS[key] = dict(isa=isa, **fields)
    return key


def serialize(value, depth=0):
    """Write the OpenStep property list used by Xcode project files."""
    tab = "\t"*depth
    if isinstance(value, dict):
        return "{\n" + "".join(f"{tab}\t{k} = {serialize(v,depth+1)};\n" for k,v in value.items()) + tab + "}"
    if isinstance(value, list):
        return "("+ "".join(serialize(v,depth+1)+"," for v in value) + ")"
    if isinstance(value, str) and value in OBJECTS:
        return value
    return json.dumps(value,ensure_ascii=False)


def configs(name, settings):
    """Keep bundle prefix, deployment target and push environment consistent between targets."""
    choices = []
    for profile in ["Debug","Release"]:
        values = settings.copy()
        if name == "Project":
            values.update(SWIFT_OPTIMIZATION_LEVEL="-Onone" if profile == "Debug" else "-O",
                          LC_PUSH_ENV="development" if profile == "Debug" else "production")
        choices.append(obj(name+profile,"XCBuildConfiguration",name=profile,buildSettings=values))
    return obj(name+"List","XCConfigurationList",buildConfigurations=choices,
               defaultConfigurationIsVisible=0,defaultConfigurationName="Release")


def plists(folder):
    """Configure system extension points and the per-team shared keychain access group."""
    group = "$(AppIdentifierPrefix)$(LC_IDENTIFIER)"
    values = dict(CFBundleDevelopmentRegion="zh_CN", CFBundleDisplayName=APP,
                  CFBundleExecutable="$(EXECUTABLE_NAME)", CFBundleIdentifier="$(PRODUCT_BUNDLE_IDENTIFIER)",
                  CFBundleName="$(PRODUCT_NAME)", CFBundleInfoDictionaryVersion="6.0",
                  CFBundlePackageType="$(PRODUCT_BUNDLE_PACKAGE_TYPE)",CFBundleVersion="$(CURRENT_PROJECT_VERSION)",
                  CFBundleShortVersionString="$(MARKETING_VERSION)",LittleCaseKeychainGroup=group)
    rights = {"keychain-access-groups":[group]}
    if folder == "App":
        rights["aps-environment"] = "$(LC_PUSH_ENV)"
        values.update(UILaunchScreen={},LSRequiresIPhoneOS=True,
                      NSLocalNetworkUsageDescription="访问你指定的 LittleCase 私有服务。",
                      NSCameraUsageDescription="扫描 LittleCase 配对二维码，填入服务地址和一次性配对码。",
                      CFBundleURLTypes=[dict(CFBundleURLSchemes=["littlecase"],CFBundleTypeRole="Viewer")],
                      UISupportedInterfaceOrientations=["UIInterfaceOrientationPortrait",
                                                        "UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"])
    elif folder == "Share":
        values["CFBundleDisplayName"] = "Send to LittleCase"
        rule = {"NSExtensionActivationSupports"+k:v for k,v in {
            "Text":True,"ImageWithMaxCount":20,"FileWithMaxCount":20,
            "WebURLWithMaxCount":1,"MovieWithMaxCount":10}.items()}
        values["NSExtension"] = dict(NSExtensionPointIdentifier="com.apple.share-services",
                                     NSExtensionPrincipalClass="$(PRODUCT_MODULE_NAME).ShareViewController",
                                     NSExtensionAttributes={"NSExtensionActivationRule":rule})
    else:
        values["NSExtension"] = dict(NSExtensionPointIdentifier="com.apple.widgetkit-extension")
    for file, data in [("Info.plist",values),("Access.entitlements",rights)]:
        (IOS/folder/file).write_bytes(plistlib.dumps(data))


def source_files():
    """Reference each Swift source only once in the project navigator."""
    files = {}
    for folder in ["Shared",*TARGETS.values()]:
        for path in sorted((IOS/folder).glob("*.swift")):
            rel = path.relative_to(IOS).as_posix()
            files[rel] = obj(rel,"PBXFileReference",path=rel,lastKnownFileType="sourcecode.swift",sourceTree="SOURCE_ROOT")
    return files


def target(name, folder, files, products, assets):
    """Embed the two extensions in the app with explicit native target dependencies."""
    plists(folder)
    app = name == APP
    sources = [obj(name+":"+rel,"PBXBuildFile",fileRef=file) for rel,file in files.items()
               if rel.split("/")[0] in ("Shared",folder)]
    resources = [obj("AppAssets", "PBXBuildFile", fileRef=assets)] if app else []
    phases = []
    for kind, inputs in [("Sources",sources), ("Frameworks",[]), ("Resources",resources)]:
        phases.append(obj(name+kind,"PBX"+kind+"BuildPhase",buildActionMask=2147483647,
                          files=inputs,runOnlyForDeploymentPostprocessing=0))
    deps = []
    if app:
        embeds=[]
        for child in list(TARGETS)[1:]:
            proxy=obj(child+"Proxy","PBXContainerItemProxy",containerPortal=ref("root"),proxyType=1,
                      remoteGlobalIDString=ref(child),remoteInfo=child)
            deps.append(obj(child+"Dep","PBXTargetDependency",target=ref(child),targetProxy=proxy))
            embeds.append(obj(child+"Embed","PBXBuildFile",fileRef=products[child],
                              settings={"ATTRIBUTES":["RemoveHeadersOnCopy"]}))
        phases.append(obj("Embed","PBXCopyFilesBuildPhase",buildActionMask=2147483647,dstPath="",dstSubfolderSpec=13,
                          name="Embed App Extensions",files=embeds,runOnlyForDeploymentPostprocessing=0))
    settings=dict(CODE_SIGN_ENTITLEMENTS=folder+"/Access.entitlements",CODE_SIGN_STYLE="Automatic",
                  INFOPLIST_FILE=folder+"/Info.plist",GENERATE_INFOPLIST_FILE="NO",PRODUCT_NAME=name,
                  PRODUCT_BUNDLE_IDENTIFIER="$(LC_IDENTIFIER)"+("" if app else "."+folder),
                  SKIP_INSTALL="NO" if app else "YES",APPLICATION_EXTENSION_API_ONLY="NO" if app else "YES",
                  LD_RUNPATH_SEARCH_PATHS=["$(inherited)","@executable_path/Frameworks","@executable_path/../../Frameworks"])
    if app:
        settings["ASSETCATALOG_COMPILER_APPICON_NAME"] = "AppIcon"
    return obj(name,"PBXNativeTarget",buildConfigurationList=configs(name,settings),buildPhases=phases,
               buildRules=[],dependencies=deps,name=name,productName=name,productReference=products[name],
               productType="com.apple.product-type."+("application" if app else "app-extension"))


def main():
    """Create the app and extension graph and verify that every forward reference resolves."""
    PROJECT.mkdir(exist_ok=True)
    files = source_files()
    products = {name:obj(name+"Product","PBXFileReference",
                         explicitFileType="wrapper.application" if name==APP else "wrapper.app-extension",
                         path=name+(".app" if name==APP else ".appex"),sourceTree="BUILT_PRODUCTS_DIR")
                for name in TARGETS}
    products_group = obj("Products","PBXGroup",children=list(products.values()),name="Products",sourceTree="<group>")
    assets = obj("Assets","PBXFileReference",path="App/Assets.xcassets",
                 lastKnownFileType="folder.assetcatalog",sourceTree="SOURCE_ROOT")
    group = obj("Files","PBXGroup",children=list(files.values())+[assets,products_group],sourceTree="<group>")
    targets = [target(t,f,files,products,assets) for t,f in TARGETS.items()]
    settings = dict(SDKROOT="iphoneos",SUPPORTED_PLATFORMS="iphoneos iphonesimulator",IPHONEOS_DEPLOYMENT_TARGET="17.0",
                    TARGETED_DEVICE_FAMILY="1",SWIFT_VERSION="5.0",CLANG_ENABLE_MODULES="YES",
                    LC_IDENTIFIER="org.littlecase.mobile",MARKETING_VERSION="0.4.0",CURRENT_PROJECT_VERSION="4")
    root = obj("root","PBXProject",mainGroup=group,productRefGroup=products_group,projectDirPath="",projectRoot="",
               buildConfigurationList=configs("Project",settings),compatibilityVersion="Xcode 14.0",
               developmentRegion="zh_CN",knownRegions=["zh_CN","Base"],targets=targets)
    assert set(KEYS.values()) == set(OBJECTS)
    project = dict(archiveVersion=1,classes={},objectVersion=56,objects=OBJECTS,rootObject=root)
    (PROJECT/"project.pbxproj").write_text("// !$*UTF8*$!\n"+serialize(project)+"\n",encoding="utf8",newline="\n")


if __name__ == "__main__":
    main()
