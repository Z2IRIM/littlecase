using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LittleCase;

internal sealed class DocumentView : WebView2
{
    private readonly Backend backend;
    private readonly bool admin;
    private readonly string entry;
    private readonly string bundle;
    private readonly Func<string,JsonElement,Task<object?>> commands;
    private readonly Action failed;
    private const string Headers="Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"+
        "Content-Security-Policy: default-src 'none'; base-uri 'none'; connect-src 'self'; img-src 'self' blob:; media-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'none'\r\n";
    private static readonly string[] AppOps=["rates","release","panel","panel-hotkey","copy","appearance","instance","setup","management","save","reminders","notify"];
    private static readonly string[] AdminOps=["manage","copy-grant","exit-management"];

    // Use different origins and command sets. The privileged renderer never shares the inbox API.
    internal DocumentView(Backend backend,bool admin,Func<string,JsonElement,Task<object?>> commands,Action failed)
    {
        this.backend=backend;
        this.admin=admin;
        this.commands=commands;
        this.failed=failed;
        entry=admin?"https://manage.littlecase.invalid/":backend.Home;
        bundle=Path.Combine(Backend.Root,admin?@"control\ui\dist":@"web\dist");
        AllowExternalDrop=!admin;
        DefaultBackgroundColor=SystemColors.Window;
    }

    // Only the bundled document is trusted. No URL, filesystem object or arbitrary native method is exposed.
    internal async Task Load(CoreWebView2Environment env)
    {
        var options=env.CreateCoreWebView2ControllerOptions();
        options.IsInPrivateModeEnabled=true;
        await EnsureCoreWebView2Async(env,options);
        var core=CoreWebView2;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreDefaultContextMenusEnabled=false;
        core.Settings.AreDefaultScriptDialogsEnabled=false;
        core.Settings.IsStatusBarEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        core.Settings.AreBrowserAcceleratorKeysEnabled=false;
        core.Settings.IsPasswordAutosaveEnabled=false;
        core.Settings.IsGeneralAutofillEnabled=false;
        core.Settings.IsZoomControlEnabled=false;
        core.Settings.IsPinchZoomEnabled=false;
        core.Settings.IsSwipeNavigationEnabled=false;
        core.Settings.IsNonClientRegionSupportEnabled=!admin;
        core.NewWindowRequested+=(_,e)=>e.Handled=true;
        core.DownloadStarting+=(_,e)=>e.Cancel=true;
        core.PermissionRequested+=(_,e)=>e.State=CoreWebView2PermissionState.Deny;
        core.NavigationStarting+=(_,e)=>e.Cancel=e.Uri!=entry;
        core.FrameNavigationStarting+=(_,e)=>e.Cancel=true;
        core.ProcessFailed+=(_,e)=>{if(e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.BrowserProcessExited)failed();};
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=Request;
        core.WebMessageReceived+=Receive;
        using var input=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("bridge.js")!);
        var script=input.ReadToEnd().Replace("__ENTRY__",JsonSerializer.Serialize(entry))
            .Replace("__ADMIN__",admin?"true":"false").Replace("__PREFS__",Preferences.Read());
        await core.AddScriptToExecuteOnDocumentCreatedAsync(script);
        var done=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        core.NavigationCompleted+=(_,e)=>{
            if(e.IsSuccess)done.TrySetResult();
            else done.TrySetException(new IOException());
        };
        core.Navigate(entry);
        await done.Task.WaitAsync(TimeSpan.FromSeconds(20));
    }

    // Never send a credential with a remote request. Static resources bypass the socket entirely.
    private void Request(object? sender,CoreWebView2WebResourceRequestedEventArgs e)
    {
        var url=e.Request.Uri;
        if(!admin && url.StartsWith("blob:"+entry,StringComparison.Ordinal))return;
        if(!admin && backend.Available && CoreWebView2.Source==entry &&
            url.StartsWith(entry+"api/",StringComparison.Ordinal) &&
            e.ResourceContext is CoreWebView2WebResourceContext.XmlHttpRequest or CoreWebView2WebResourceContext.Fetch or CoreWebView2WebResourceContext.EventSource or CoreWebView2WebResourceContext.Image or CoreWebView2WebResourceContext.Media or CoreWebView2WebResourceContext.Other){
            e.Request.Headers.SetHeader("X-LC-Window",backend.Secret);
            return;
        }
        var path=url.StartsWith(entry,StringComparison.Ordinal)?url[entry.Length..]:"!";
        if(path=="")path="index.html";
        // The isolated console only accepts same-origin images. Serve this one embedded asset locally.
        if(admin && path=="LittleCaseMark.svg" && e.Request.Method=="GET" && e.ResourceContext==CoreWebView2WebResourceContext.Image){
            var mark=Assembly.GetExecutingAssembly().GetManifestResourceStream("LittleCaseMark.svg")!;
            e.Response=CoreWebView2.Environment.CreateWebResourceResponse(mark,200,"OK",Headers+"Content-Type: image/svg+xml");
            return;
        }
        if(e.Request.Method=="GET" && Regex.IsMatch(path,@"\A(index\.html|assets/[a-zA-Z0-9_.-]+\.(js|css))\z")){
            var file=Path.Combine(bundle,path);
            if(File.Exists(file)){
                string mime=Path.GetExtension(file) switch {".css"=>"text/css",".js"=>"text/javascript",_=>"text/html"};
                e.Response=CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(File.ReadAllBytes(file)),200,"OK",Headers+"Content-Type: "+mime+"; charset=utf-8");
                return;
            }
        }
        e.Response=CoreWebView2.Environment.CreateWebResourceResponse(null,403,"Forbidden",Headers);
    }

    // Reject subframe, oversized, foreign-origin and cross-role messages before dispatch.
    private async void Receive(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        if(e.Source!=entry||CoreWebView2.Source!=entry)return;
        var id=0;
        try{
            var raw=e.WebMessageAsJson;
            if(raw.Length>660000)throw new InvalidDataException();
            using var doc=JsonDocument.Parse(raw);
            var msg=doc.RootElement;
            id=msg.GetProperty("id").GetInt32();
            var op=msg.GetProperty("op").GetString()!;
            var args=msg.GetProperty("args");
            if(!(admin?AdminOps:AppOps).Contains(op)||args.ValueKind!=JsonValueKind.Array||args.GetArrayLength()>2)
                throw new InvalidDataException();
            var result=await commands(op,args);
            Post(new {id,result});
        }catch{Post(new {id,failed=true});}
    }

    // Send a response only to this controller's currently visible origin.
    private void Post(object message)
    {
        if(IsDisposed||Disposing||CoreWebView2?.Source!=entry)return;
        CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }
    internal void Dispatch(string topic,object? value=null)=>Post(new {topic,value});
}
