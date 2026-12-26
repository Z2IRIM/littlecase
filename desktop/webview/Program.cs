using Microsoft.Web.WebView2.Core;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace LittleCase;

internal static class Program
{
    // Route a second launch to the existing instance without starting a second inbox stream.
    [STAThread]
    internal static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var name=@"Local\LittleCase.WebView2."+WindowsIdentity.GetCurrent().User!.Value;
        using var mutex=new Mutex(true,name,out var first);
        using var show=new EventWaitHandle(false,EventResetMode.AutoReset,name+".show");
        using var admin=new EventWaitHandle(false,EventResetMode.AutoReset,name+".manage");
        bool manage=args.Contains("--manage");
        if(!first){(manage?admin:show).Set();return;}
        using var shell=new Shell(manage);
        using var signals=new System.Windows.Forms.Timer{Interval=250};
        signals.Tick+=(_,_)=>{
            if(show.WaitOne(0))shell.Open(false);
            if(admin.WaitOne(0))shell.Open(true);
        };
        signals.Start();
        Application.Run(shell);
        signals.Stop();
        mutex.ReleaseMutex();
        mutex.Dispose(); // A replacement process must be able to create the single-instance object.
        if(shell.LaunchAfterExit is string path)Process.Start(new ProcessStartInfo(path){UseShellExecute=false});
    }
}

internal sealed partial class Shell : Form
{
    private readonly Backend backend;
    private CoreWebView2Environment environment=null!;
    private DocumentView? app,console;
    private bool stopping,closed,opening,ready,quit,managementRequested,checking,shutdownForUpdate;
    internal string? LaunchAfterExit=>shutdownForUpdate?restart:null;

    // Preserve the original frameless title strip, flyout and normal window geometry.
    internal Shell(bool manage)
    {
        managementRequested=manage;
        Text="LittleCase";
        FormBorderStyle=FormBorderStyle.None;
        AutoScaleMode=AutoScaleMode.None;
        StartPosition=FormStartPosition.CenterScreen;
        Icon=Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        ClientSize=new Size(Px(1100),Px(820));
        Opacity=0;
        backend=new Backend{Native=Native,Notify=Progress,Lost=Unavailable};
        Shown+=Boot;
        FormClosing+=CloseRequested;
        ConfigurePanel();
    }

    // Create the private profile and wait for the existing React code to select tray or setup mode.
    private async void Boot(object? sender,EventArgs e)
    {
        try{
            var area=Screen.FromControl(this).WorkingArea;
            Width=Math.Min(Width,area.Width);
            Height=Math.Min(Height,area.Height);
            CenterToScreen();
            await backend.Start();
            remind=File.Exists(reminders)&&File.ReadAllText(reminders)=="on";
            LoadPanelHotkey();
            environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Backend.Local,"WebView2"));
            if(stopping)return;
            app=new DocumentView(backend,false,AppCall,Unavailable){Dock=DockStyle.Fill};
            Controls.Add(app);
            await app.Load(environment);
            await Measure();
            ready=true;
            tray.Visible=true;
            if(managementRequested)await ShowManagement();
            if(Opacity==0){
                await Task.Delay(2000);
                if(!stopping && Opacity==0)Opacity=1;
            }
        }catch{Unavailable();}
    }

    // Stop presenting stale cached information after a renderer or IPC failure.
    private void Unavailable()
    {
        if(stopping||closed)return;
        quit=true;
        MessageBox.Show("无法启动或维持本机连接。请检查安装文件和 Microsoft Edge WebView2 运行时。","LittleCase",MessageBoxButtons.OK,MessageBoxIcon.Error);
        Close();
    }

    // Control events go only to their owning document, never to the inactive inbox bridge.
    private void Progress(string topic,JsonElement value)
    {
        if(stopping)return;
        if(topic=="upgrade-progress")console?.Dispatch(topic,value);
        else if(topic is "setup-progress" or "release-state" or "rates-changed")app?.Dispatch(topic,value);
        else if(topic=="restart"&&restart!=null){
            shutdownForUpdate=quit=true;
            BeginInvoke(Close);
        }
    }

    // The management document overlays the inbox, preserving drafts and pending transfers.
    private async Task<bool> ShowManagement()
    {
        if(console!=null)return true;
        if(opening||stopping||!ready)return false;
        opening=true;
        try{
            if(!(await backend.Call("management")).GetBoolean())return false;
            console=new DocumentView(backend,true,AdminCall,()=>_=ExitManagement());
            Mode(inbox);
            app!.Dispatch("panel-management",true);
            Controls.Add(console);
            console.BringToFront();
            ResizeConsole();
            await console.Load(environment);
            console.Focus();
            Opacity=1;
            return true;
        }catch{
            await ExitManagement();
            return false;
        }finally{opening=false;}
    }

    // Keep the trusted title-bar controls accessible above the private renderer.
    private void ResizeConsole()
    {
        if(console==null)return;
        var offset=Px(34);
        console.SetBounds(0,offset,ClientSize.Width,Math.Max(1,ClientSize.Height-offset));
    }

    // The child renderer has a narrower operation set than the inbox.
    private async Task<object?> AdminCall(string op,JsonElement args)
    {
        if(op=="exit-management"){await ExitManagement();return true;}
        return await backend.Call(op,args.Clone());
    }

    // Never disconnect an SSH mutation halfway through returning to the inbox.
    private async Task ExitManagement()
    {
        if(stopping||console==null)return;
        if(!(await backend.Call("exit-management")).GetBoolean())return;
        var old=console;
        console=null;
        old?.Dispose();
        Mode(inbox);
        app?.Dispatch("panel-management",false);
        app?.Dispatch("management-closed");
        app?.Focus();
    }

    // Wait for the backend to authorize shutdown, leaving tray-only close behavior unchanged.
    private async void CloseRequested(object? sender,FormClosingEventArgs e)
    {
        if(closed)return;
        e.Cancel=true;
        if(stopping||checking)return;
        if(flyout&&!quit&&e.CloseReason==CloseReason.UserClosing){Hide();return;}
        checking=true;
        await Task.Yield();
        try{
            if(backend.Available&&!shutdownForUpdate&&!(await backend.Call("can-close")).GetBoolean()){
                quit=false;
                return;
            }
        }catch{ /* The backend may already have exited. */ }
        finally{checking=false;}
        stopping=true;
        ReleasePanelHotkey();
        tray.Visible=false;
        Hide();
        blur.Dispose();
        tray.Dispose();
        console?.Dispose();
        app?.Dispose();
        await backend.Stop();
        closed=true;
        Close();
    }
}
