import { app, BrowserWindow, clipboard, ipcMain, Menu } from 'electron'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const entry=pathToFileURL(join(import.meta.dirname,'ui/dist/index.html')).href
const commands=new Set(['status','issue','cancel','revoke','reset','policy','cleanup','backup','verify','delete',
  'stage','discard','activate','start','restart','check'])
let client, pending, window
let queue=Promise.resolve()

// Confine this transport to one pinned endpoint and one fixed remote command.
function connect() {
  const home=join(process.env.LOCALAPPDATA,'Programs','LittleCaseConsole')
  const child=spawn(join(process.env.SystemRoot,'System32','OpenSSH','ssh.exe'),[
    '-T','-F',join(home,'host.conf'),'-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ClearAllForwardings=yes','-o','ForwardAgent=no','-o','ForwardX11=no','-o','ConnectTimeout=15',
    '-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3','littlecase-vps','sudo','-n','/opt/littlecase/console'
  ],{windowsHide:true,stdio:['pipe','pipe','ignore']})
  client=child
  let buffer=''
  // Reject partial responses and leave retries to explicit user actions.
  const close=()=>{
    if(client!==child)return
    client=null
    child.kill()
    pending?.(null)
    pending=null
  }
  child.on('close',close).on('error',close)
  child.stdin.on('error',close)
  child.stdout.setEncoding('utf8').on('data',part=>{
    if(client!==child)return
    buffer+=part
    if(!pending||buffer.length>8388608)return close()
    if(!buffer.endsWith('\n'))return
    try {
      const response=JSON.parse(buffer)
      buffer=''
      pending(response)
      pending=null
    } catch {close()}
  })
}

// Send only JSON on stdin, never pass form fields or pairing codes in command arguments.
function call(message) {
  return new Promise(resolve=>{
    if(!client)connect()
    pending=resolve
    client.stdin.write(message+'\n')
  })
}

// Match both the sender and its top level document.
function trusted(event) {
  return window&&!window.isDestroyed()&&event.sender===window.webContents&&
    event.senderFrame===window.webContents.mainFrame&&event.senderFrame.url===entry
}

// Expose a single isolated renderer with no remote navigation, downloads or OS permissions.
function launch() {
  Menu.setApplicationMenu(null)
  window=new BrowserWindow({width:1100,height:820,minWidth:680,minHeight:560,show:false,
    title:'LittleCase 服务管理',webPreferences:{preload:join(import.meta.dirname,'preload.cjs'),
      partition:'littlecase-control',sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}})
  const page=window.webContents
  page.setWindowOpenHandler(()=>({action:'deny'}))
  page.on('will-navigate',e=>e.preventDefault())
  page.on('will-attach-webview',e=>e.preventDefault())
  page.session.setPermissionCheckHandler(()=>false)
  page.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
  page.session.on('will-download',e=>e.preventDefault())
  ipcMain.handle('manage',(event,input)=>{
    if(!trusted(event)||!commands.has(input?.op))return null
    const message=JSON.stringify(input)
    if(Buffer.byteLength(message)>8190)return null
    queue=queue.then(()=>call(message)).catch(()=>null)
    return queue
  })
  ipcMain.handle('copy-grant',(event,code)=>{
    if(!trusted(event)||typeof code!=='string'||!/^[a-f0-9]{32}$/.test(code))return false
    clipboard.writeText(code)
    return true
  })
  window.once('ready-to-show',()=>window.show())
  window.loadURL(entry)
}

if(!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',()=>{
    if(window?.isMinimized())window.restore()
    window?.focus()
  })
  app.on('window-all-closed',()=>{client?.kill();app.quit()})
  app.whenReady().then(launch)
}
