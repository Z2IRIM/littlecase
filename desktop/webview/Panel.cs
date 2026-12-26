using System.Runtime.InteropServices;

namespace LittleCase;

internal sealed partial class Shell
{
    private const int DwmwaWindowCornerPreference=33;
    private const int DwmwcpRound=2;

    // Set a desktop compositor attribute on the native window, including its WebView2 children.
    [DllImport("dwmapi.dll",ExactSpelling=true)]
    private static extern int DwmSetWindowAttribute(nint window,int attribute,in int value,int size);

    // Switching ShowInTaskbar recreates the HWND. Request system rounding for every new handle.
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if(OperatingSystem.IsWindowsVersionAtLeast(10,0,22000))
            _=DwmSetWindowAttribute(Handle,DwmwaWindowCornerPreference,DwmwcpRound,sizeof(int));
        RestorePanelHotkey();
    }

    // ShowInTaskbar can destroy the old window before the form itself is disposed.
    protected override void OnHandleDestroyed(EventArgs e)
    {
        ReleasePanelHotkey();
        hotkeyWindow=0;
        base.OnHandleDestroyed(e);
    }

    private readonly NotifyIcon tray=new();
    private readonly System.Windows.Forms.Timer blur=new(){Interval=150};
    private bool inbox,flyout,pinned,choosing;
    private Rectangle normal;
    private Point? trayAnchor;
    private long hiddenAt;
    private double textScale=1;
    // Convert the original CSS dimensions including the OS text size setting.
    private double PixelRatio=>DeviceDpi/96.0*textScale;
    private int Px(int value)=>(int)Math.Round(value*PixelRatio);

    // Match the old frameless client area's rounded side insets. WebView2 rounds the
    // viewport up to a whole DIP, so give it the lower physical edge of that DIP.
    private int FlyoutWidth()
    {
        var side=Math.Max(0,Math.Ceiling(PixelRatio-0.5)-1);
        var logical=Math.Round((Math.Ceiling(472*PixelRatio)-side*2)/PixelRatio);
        return (int)Math.Floor(Math.Min(logical,472)*PixelRatio+0.0001);
    }

    // Match Chromium's effective pixels including the Windows accessibility text scale.
    private async Task Measure()
    {
        if(app?.CoreWebView2==null || stopping)return;
        var json=await app.CoreWebView2.ExecuteScriptAsync("window.devicePixelRatio");
        if(stopping||!double.TryParse(json,System.Globalization.CultureInfo.InvariantCulture,out double ratio))return;
        double scale=ratio*96.0/DeviceDpi;
        if(scale<0.8||scale>2.5||(ready&&Math.Abs(scale-textScale)<0.0001))return;
        textScale=scale;
        var screen=Screen.FromControl(this).WorkingArea;
        int width=Math.Min(Px(1100),screen.Width),height=Math.Min(Px(820),screen.Height);
        if(!ready){
            normal=new Rectangle(screen.Left+(screen.Width-width)/2,screen.Top+(screen.Height-height)/2,width,height);
            if(!flyout)Bounds=normal;
        }
        if(flyout)Locate(null);
        else MinimumSize=new Size(Px(320),Px(440));
        ResizeConsole();
    }

    // Keep the tray icon alive while the flyout is hidden and reserve an explicit quit command.
    private void ConfigurePanel()
    {
        tray.Icon=Icon;
        tray.Text="LittleCase";
        var menu=new ContextMenuStrip();
        menu.Items.Add("打开 LittleCase",null,(_,_)=>Open(false));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出 LittleCase",null,(_,_)=>{quit=true;Close();});
        tray.ContextMenuStrip=menu;
        tray.MouseClick+=(_,e)=>{
            if(e.Button!=MouseButtons.Left)return;
            if(flyout&&Visible)Hide();
            else if(Environment.TickCount64-hiddenAt>200)Open(false,Cursor.Position);
            hiddenAt=0;
        };
        tray.BalloonTipClicked+=(_,_)=>{
            if(latestNotice==null)return;
            Open(false);
            app?.Dispatch("open-item",latestNotice);
            latestNotice=null;
        };
        Deactivate+=(_,_)=>{if(flyout&&!pinned&&!choosing&&!stopping)blur.Start();};
        Activated+=(_,_)=>blur.Stop();
        blur.Tick+=(_,_)=>{
            blur.Stop();
            if(flyout&&!pinned&&!choosing&&!ContainsFocus&&Form.ActiveForm!=this&&Visible&&Enabled){
                hiddenAt=Environment.TickCount64;
                Hide();
            }
        };
        Resize+=(_,_)=>ResizeConsole();
        DpiChanged+=(_,_)=>BeginInvoke(async ()=>{
            if(stopping)return;
            if(flyout)Locate(null);
            ResizeConsole();
            try{await Measure();}catch{if(!stopping)Unavailable();}
        });
    }

    // A tray click targets the display that contains the click, including negative coordinates.
    private void Locate(Point? anchor)
    {
        if(anchor!=null)trayAnchor=anchor;
        anchor=trayAnchor;
        var display=anchor is Point at?Screen.FromPoint(at):Screen.PrimaryScreen!;
        if(anchor is Point saved&&!display.Bounds.Contains(saved))anchor=trayAnchor=null;
        var area=display.WorkingArea;
        var bounds=display.Bounds;
        bool top=anchor is Point p?p.Y<bounds.Top+bounds.Height/2:area.Top>bounds.Top;
        bool left=anchor is Point q?q.X<bounds.Left+bounds.Width/2:area.Left>bounds.Left;
        int gap=Px(10),width=Math.Min(FlyoutWidth(),area.Width-2*gap);
        int height=Math.Min((int)Math.Floor(708*PixelRatio+0.0001),area.Height-2*gap);
        SetBounds(left?area.Left+gap:area.Right-gap-width,top?area.Top+gap:area.Bottom-gap-height,width,height);
        app?.Dispatch("panel-edge",top?"top":"bottom");
    }

    // Hide without destroying either document. A second launch foregrounds the existing window.
    internal async void Open(bool management,Point? anchor=null)
    {
        if(stopping)return;
        if(!ready){managementRequested|=management;return;}
        if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
        if(flyout)Locate(anchor);
        Show();
        Activate();
        (console??app)?.Focus();
        if(flyout)app?.Dispatch("panel-show");
        if(management)await ShowManagement();
    }

    // Switch between the fixed panel and a normal resizable setup/management window.
    private void Mode(bool room)
    {
        inbox=room;
        if(!room)pinned=false;
        bool next=room&&console==null;
        if(flyout==next)return;
        blur.Stop();
        flyout=next;
        if(flyout){
            if(WindowState==FormWindowState.Maximized)WindowState=FormWindowState.Normal;
            normal=Bounds;
            MinimumSize=Size.Empty;
            ShowInTaskbar=false;
            RestorePanelHotkey();
            TopMost=pinned;
            Locate(null);
        }else{
            ReleasePanelHotkey();
            TopMost=false;
            ShowInTaskbar=true;
            MinimumSize=new Size(Px(320),Px(440));
            Bounds=normal;
            if(!Visible)Show();
        }
    }

    // Map only the established React panel controls onto this form.
    private object? PanelCommand(string verb)
    {
        switch(verb){
            case "room":case "setup":
                Mode(verb=="room");
                if(!flyout)MinimumSize=new Size(Px(320),Px(440));
                Opacity=1;
                return pinned;
            case "pin":
                if(flyout)TopMost=pinned=!pinned;
                return pinned;
            case "hide":if(flyout)Hide();break;
            case "close":BeginInvoke(Close);break;
            case "minimize":if(!flyout)WindowState=FormWindowState.Minimized;break;
            case "maximize":
                if(!flyout){
                    MaximizedBounds=Screen.FromControl(this).WorkingArea;
                    WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
                }
                break;
            case "picking":choosing=true;blur.Stop();break;
            case "picked":choosing=false;break;
            default:throw new InvalidOperationException();
        }
        return null;
    }

    // Handle this panel's registered shortcut and the usual window layout messages.
    protected override void WndProc(ref Message m)
    {
        if(m.Msg==WmHotkey&&m.WParam==PanelHotkeyId){
            TogglePanelFromHotkey(m.HWnd);
            return;
        }
        if(m.Msg==0x0112 && (m.WParam.ToInt64()&0xfff0)==0xf030){
            if(flyout)return;
            MaximizedBounds=Screen.FromControl(this).WorkingArea;
        }
        base.WndProc(ref m);
        if(flyout&&m.Msg is 0x007e or 0x001a)Locate(null);
        if(m.Msg==0x0084 && !flyout && WindowState==FormWindowState.Normal && (int)m.Result==1){
            var point=PointToClient(Cursor.Position);
            var zone=Px(5);
            int x=point.X<zone?1:point.X>=ClientSize.Width-zone?2:0;
            int y=point.Y<zone?1:point.Y>=ClientSize.Height-zone?2:0;
            if(x+y!=0)m.Result=y==0?9+x:y==1?12+x:15+x;
        }
    }
}
