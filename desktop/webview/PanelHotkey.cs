using System.Runtime.InteropServices;
using System.Text.Json;

namespace LittleCase;

internal sealed partial class Shell
{
    private const int WmHotkey=0x0312, PanelHotkeyId=0x4C43;
    private const uint ModControl=0x0002, ModNoRepeat=0x4000;
    private const int HotkeyAlreadyRegistered=1409, HotkeyNotRegistered=1419;
    private static readonly string HotkeyPath=Path.Combine(Backend.Local,"panel-hotkey.txt");
    private bool hotkeyEnabled;
    private nint hotkeyWindow;
    private string? hotkeyError;

    // Register only the fixed panel shortcut, without subscribing to other keystrokes.
    [DllImport("user32.dll",ExactSpelling=true,SetLastError=true)]
    private static extern bool RegisterHotKey(nint window,int id,uint modifiers,uint key);

    // Remove the binding from the exact window handle that owns it.
    [DllImport("user32.dll",ExactSpelling=true,SetLastError=true)]
    private static extern bool UnregisterHotKey(nint window,int id);

    // The setting belongs to this Windows profile, independent of the paired server.
    private void LoadPanelHotkey()
    {
        try{hotkeyEnabled=File.Exists(HotkeyPath)&&File.ReadAllText(HotkeyPath)=="on";}
        catch(Exception e) when(e is IOException or UnauthorizedAccessException){
            hotkeyError="无法读取面板快捷键设置。";
        }
    }

    // Never register twice on a handle, even when switching taskbar mode recreates it.
    private bool BindPanelHotkey()
    {
        if(hotkeyWindow!=0)return true;
        if(!RegisterHotKey(Handle,PanelHotkeyId,ModControl|ModNoRepeat,(uint)Keys.Space)){
            hotkeyError=Marshal.GetLastWin32Error()==HotkeyAlreadyRegistered
                ?"Ctrl + Space 已被占用，快捷键未生效。请检查输入法或其他应用。"
                :"无法启用 Ctrl + Space，请检查系统快捷键设置。";
            return false;
        }
        hotkeyWindow=Handle;
        hotkeyError=null;
        return true;
    }

    // Release only our own registration. A destroyed handle cannot retain ownership.
    private bool ReleasePanelHotkey()
    {
        if(hotkeyWindow==0)return true;
        if(!UnregisterHotKey(hotkeyWindow,PanelHotkeyId)&&Marshal.GetLastWin32Error()!=HotkeyNotRegistered){
            hotkeyError="无法释放面板快捷键，请重启 LittleCase。";
            return false;
        }
        hotkeyWindow=0;
        return true;
    }

    // Restore a saved preference only for the paired flyout, including while hidden.
    private void RestorePanelHotkey()
    {
        if(flyout&&hotkeyEnabled&&IsHandleCreated&&!stopping)BindPanelHotkey();
    }

    // Keep the previous preference if registration or the local write fails.
    private void ChangePanelHotkey(bool enabled)
    {
        if(enabled==hotkeyEnabled&&enabled==(hotkeyWindow!=0)&&hotkeyError==null)return;
        bool changed=enabled?BindPanelHotkey():ReleasePanelHotkey();
        if(!changed)return;
        try{
            if(enabled)File.WriteAllText(HotkeyPath,"on");
            else File.Delete(HotkeyPath);
            hotkeyEnabled=enabled;
            hotkeyError=null;
        }catch(Exception e) when(e is IOException or UnauthorizedAccessException){
            if(hotkeyEnabled)RestorePanelHotkey();
            else ReleasePanelHotkey();
            hotkeyError="无法保存面板快捷键设置。";
        }
    }

    // Only the paired inbox may change this flag. The page cannot supply a key or a command.
    private object PanelHotkey(JsonElement args)
    {
        if(!flyout||stopping||!IsHandleCreated||args.GetArrayLength()>1)throw new InvalidOperationException();
        if(args.GetArrayLength()==1)ChangePanelHotkey(args[0].GetBoolean());
        return new {enabled=hotkeyEnabled,error=hotkeyError};
    }

    // Ignore stale messages and keep native file dialogs and management work undisturbed.
    private void TogglePanelFromHotkey(nint window)
    {
        if(hotkeyWindow==0||window!=hotkeyWindow||!hotkeyEnabled||!flyout||!ready||
            stopping||opening||choosing||!Enabled)return;
        blur.Stop();
        if(Visible)Hide();
        else Open(false);
    }
}
