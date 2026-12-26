using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LittleCase;

internal static class Preferences
{
    private static readonly string PathName=Path.Combine(Backend.User,"appearance.json");

    // Only whitelisted visual preferences may be persisted across WebView2 sessions.
    private static string Validate(string text)
    {
        if(text.Length>512)throw new InvalidDataException();
        using var doc=JsonDocument.Parse(text);
        var input=doc.RootElement;
        var avatar=input.GetProperty("avatar").GetString();
        var tone=input.GetProperty("tone").GetString();
        var theme=input.GetProperty("theme").GetString();
        var size=input.GetProperty("size").GetInt32();
        var avatars=input.GetProperty("avatars").GetBoolean();
        if(avatar is not ("cat" or "bunny" or "bear" or "puppy" or "panda" or "penguin"
            or "fox" or "tiger" or "koala" or "frog" or "duck" or "owl"
            or "deer" or "seal" or "hamster" or "raccoon" or "lion" or "sheep")
            ||tone is not ("pine" or "blue" or "iris" or "rock")
            ||theme is not ("light" or "dark" or "system")||size is not (14 or 15 or 17))
            throw new InvalidDataException();
        return JsonSerializer.Serialize(new {avatar,tone,theme,size,avatars});
    }

    // Read only the last uncompressed appearance value in the legacy origin's active
    // journal. Skip deletions, fragments and compacted formats. Never open the DB for writing.
    private static string LegacyAppearance()
    {
        var folder=new DirectoryInfo(Path.Combine(Backend.User,"Local Storage","leveldb"));
        if(!folder.Exists||folder.LinkTarget!=null||folder.Parent!.LinkTarget!=null)return "null";
        var journal=folder.EnumerateFiles().Where(f=>Regex.IsMatch(f.Name,@"\A[0-9]+\.(log|ldb)\z"))
            .OrderByDescending(f=>f.LastWriteTimeUtc).FirstOrDefault();
        if(journal==null||journal.Extension!=".log"||journal.LinkTarget!=null)return "null";
        using var file=journal.Open(FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
        if(file.Length is <50 or >1048576)return "null";
        var bytes=new byte[file.Length];
        file.ReadExactly(bytes);
        ReadOnlySpan<byte> key="_littlecase://app\0\u0001windows.appearance"u8;
        var index=bytes.AsSpan().LastIndexOf(key);
        if(index<2||bytes[index-2]!=1||bytes[index-1]!=key.Length)return "null";
        int start=index+key.Length;
        if(start+2>=bytes.Length||bytes[start+1]!=1)return "null";
        int length=bytes[start]-1;
        if(length is <2 or >126||start+2+length>bytes.Length)return "null";
        return Validate(System.Text.Encoding.ASCII.GetString(bytes,start+2,length));
    }

    // WebView2 preferences take precedence. An unknown format uses the original UI defaults.
    internal static string Read()
    {
        try{return File.Exists(PathName)?Validate(File.ReadAllText(PathName)):LegacyAppearance();}
        catch{return "null";}
    }

    // Serialize only normalized appearance keys; never persist arbitrary document data.
    internal static void Save(string text)=>File.WriteAllText(PathName,Validate(text));
}

internal sealed partial class Shell
{
    private readonly string reminders=Path.Combine(Backend.User,"notify.txt");
    private string? restart;
    private bool remind;
    private string? latestNotice;

    // Keep the clipboard, key paths, and download destination on the trusted side of the bridge.
    private object? Native(string task,JsonElement value)
    {
        switch(task){
            case "read-invite":
                var text=Clipboard.GetText();
                return text.Length<1024?text:"";
            case "copy-grant":
                Clipboard.SetText(value.GetString()!);
                return true;
            case "choose-key":
                using(var open=new OpenFileDialog{Title="选择 SSH 私钥",CheckFileExists=true,RestoreDirectory=true})
                    return Pick(open);
            case "save-path":
                var name=value.GetString()!;
                if(name.Length is <1 or >255 || name.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new InvalidDataException();
                using(var save=new SaveFileDialog{FileName=name,OverwritePrompt=true,RestoreDirectory=true,
                    InitialDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads")})
                    return Pick(save);
            case "switch-version":
                ChangeVersion(value.GetString()!);
                return true;
            default: throw new InvalidOperationException();
        }
    }

    // Native dialogs temporarily suspend automatic flyout dismissal.
    private string? Pick(FileDialog picker)
    {
        choosing=true;
        blur.Stop();
        try{return picker.ShowDialog(this)==DialogResult.OK?picker.FileName:null;}
        finally{choosing=false;}
    }

    // Only the signed, locally installed version selected by the update worker can be started.
    private void ChangeVersion(string version)
    {
        if(!Regex.IsMatch(version,@"\A\d{1,9}\.\d{1,9}\.\d{1,9}\z")||
           Version.Parse(version)<=new Version(Application.ProductVersion.Split('+')[0]))throw new InvalidDataException();
        var root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","LittleCase");
        var folder=Path.Combine(root,version);
        var exe=Path.Combine(folder,"LittleCase.exe");
        if(!File.Exists(exe)||new DirectoryInfo(folder).LinkTarget!=null||new FileInfo(exe).LinkTarget!=null)
            throw new InvalidDataException();
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true)!)!;
        var programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        dynamic main=shell.CreateShortcut(Path.Combine(programs,"LittleCase.lnk"));
        main.TargetPath=exe;
        main.WorkingDirectory=folder;
        main.IconLocation=exe+",0";
        main.Arguments="";
        main.Save();
        var adminPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"LittleCase 服务管理.lnk");
        if(File.Exists(adminPath)){
            dynamic previous=shell.CreateShortcut(adminPath);
            string target=previous.TargetPath;
            if(previous.Arguments=="--manage"&&target.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase)&&
                target.EndsWith("\\LittleCase.exe",StringComparison.OrdinalIgnoreCase)){
                File.Copy(adminPath,Path.Combine(folder,"previous-management.lnk"));
                previous.TargetPath=exe;
                previous.WorkingDirectory=folder;
                previous.IconLocation=exe+",0";
                previous.Save();
            }
        }
        restart=exe;
    }

    // Only a generic notification is visible to the OS. The renderer rechecks authorization on click.
    private void Notify(string id)
    {
        if(!remind||!Guid.TryParseExact(id,"D",out _)||latestNotice==id)return;
        latestNotice=id;
        tray.ShowBalloonTip(5000,"LittleCase","收件箱有新内容",ToolTipIcon.None);
    }

    // App-owned desktop requests never permit the page to select a system path.
    private async Task<object?> AppCall(string op,JsonElement args)
    {
        switch(op){
            case "panel":return PanelCommand(args[0].GetString()!);
            case "panel-hotkey":return PanelHotkey(args);
            case "management":return await ShowManagement();
            case "appearance":Preferences.Save(args[0].GetString()!);return true;
            case "copy":
                var content=args[0].GetString()!;
                if(content.Length>100000)throw new InvalidDataException();
                if(content.Length==0)Clipboard.Clear();else Clipboard.SetText(content);
                return true;
            case "reminders":
                if(args[0].ValueKind is JsonValueKind.True or JsonValueKind.False){
                    File.WriteAllText(reminders,args[0].GetBoolean()?"on":"off");
                    remind=args[0].GetBoolean();
                }
                return remind;
            case "notify":Notify(args[0].GetString()!);return true;
            default:return await backend.Call(op,args.Clone());
        }
    }
}
