using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LittleCase;

internal sealed class Backend
{
    internal static readonly string Root=Path.Combine(AppContext.BaseDirectory,"resources","app");
    internal static readonly string User=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"LittleCase");
    internal static readonly string Local=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LittleCase");
    private readonly Dictionary<int,TaskCompletionSource<JsonElement>> pending=new();
    private readonly TaskCompletionSource ready=new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly Process child=new();
    private int serial;
    private bool started, stopping;
    internal string Home { get; private set; }="";
    internal string Secret { get; private set; }="";
    internal required Func<string,JsonElement,object?> Native;
    internal required Action<string,JsonElement> Notify;
    internal required Action Lost;
    internal bool Available => started && !stopping && !child.HasExited;

    // Start only the adjacent verified runtime; the child receives no command-line credentials.
    internal async Task Start()
    {
        Directory.CreateDirectory(User);
        var utf8=new UTF8Encoding(false);
        var info=new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory,"runtime","node.exe")){
            WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardInputEncoding=utf8,StandardOutputEncoding=utf8,StandardErrorEncoding=utf8
        };
        info.Environment.Remove("NODE_OPTIONS");
        info.Environment.Remove("NODE_PATH");
        info.Environment.Remove("NODE_TLS_REJECT_UNAUTHORIZED");
        info.Environment["APPDATA"]=Path.GetDirectoryName(User);
        info.ArgumentList.Add(Path.Combine(Root,"desktop","main.mjs"));
        child.StartInfo=info;
        started=child.Start();
        child.BeginErrorReadLine();
        _=Read();
        await ready.Task.WaitAsync(TimeSpan.FromSeconds(28));
    }

    // Requests and replies are serialized on the UI dispatcher; out-of-order responses are matched by id.
    internal async Task<JsonElement> Call(string op,object? args=null)
    {
        if(!Available)throw new IOException();
        var id=++serial;
        var job=new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending.Add(id,job);
        try{
            Write(new {id,op,args=args??Array.Empty<string>()});
            return await job.Task;
        }finally{pending.Remove(id);}
    }

    // The redirected input is private to the backend and never accepts a raw web message.
    private void Write(object value)=>child.StandardInput.WriteLine(JsonSerializer.Serialize(value));

    // Match the local endpoint handshake, native dialogs, progress events, and operation results.
    private async Task Read()
    {
        try{
            while(await child.StandardOutput.ReadLineAsync() is string line){
                if(stopping)break;
                using var doc=JsonDocument.Parse(line);
                var msg=doc.RootElement;
                if(msg.TryGetProperty("ready",out var connected)){
                    var port=connected.GetProperty("port").GetInt32();
                    Secret=connected.GetProperty("secret").GetString()!;
                    if(ready.Task.IsCompleted||port is <1 or >65535||!Regex.IsMatch(Secret,"^[a-f0-9]{64}$"))
                        throw new InvalidDataException();
                    Home=$"http://127.0.0.1:{port}/";
                    ready.SetResult();
                }else if(msg.TryGetProperty("topic",out var topic)){
                    Notify(topic.GetString()!, msg.TryGetProperty("value",out var value)?value.Clone():default);
                }else if(msg.TryGetProperty("task",out var name)){
                    var answer=msg.GetProperty("id").GetInt32();
                    try{
                        var result=Native(name.GetString()!,msg.TryGetProperty("value",out var value)?value:default);
                        Write(new {answer,value=result});
                    }catch{Write(new {answer,failed=true});}
                }else if(pending.TryGetValue(msg.GetProperty("id").GetInt32(),out var job)){
                    if(msg.TryGetProperty("failed",out _))job.TrySetException(new IOException());
                    else job.TrySetResult(msg.GetProperty("result").Clone());
                }
            }
        }catch{ /* Fail all operations closed without printing child output. */ }
        finally{
            ready.TrySetException(new IOException());
            foreach(var job in pending.Values)job.TrySetException(new IOException());
            if(!stopping && ready.Task.IsCompletedSuccessfully)Lost();
        }
    }

    // End the private channel before disposing the owning window.
    internal async Task Stop()
    {
        stopping=true;
        if(started){
            try{
                child.StandardInput.Close();
                await child.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3));
            }catch{try{if(!child.HasExited)child.Kill(true);}catch{}}
        }
        child.Dispose();
    }
}
