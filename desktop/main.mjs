import { app,BrowserWindow,clipboard,dialog,ipcMain,Notification,protocol,session } from 'electron'
import { fileURLToPath } from 'node:url'
import { createWriteStream,existsSync,readFileSync,writeFileSync } from 'node:fs'
import { unlink,rename } from 'node:fs/promises'
import { join,basename } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { root,uuid,route,trustSystem,instance,fetchOwner } from './transport.mjs'
import { setupWindow,showManagement } from './management.mjs'

protocol.registerSchemesAsPrivileged([{scheme:'littlecase',privileges:{
  standard:true,secure:true,supportFetchAPI:true,stream:true
}}])
app.setName('LittleCase')
app.setAppUserModelId('org.littlecase.desktop')
let win
let setup
let settings
let reminders=false
const notices=new Map()

// Restrict all IPC to this application's isolated top-level frame.
function action(name,handler) {
  ipcMain.handle(name,(event,...args)=>{
    if(event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame || event.senderFrame.url!==root)
      throw new Error('无效来源')
    return handler(...args)
  })
}

// Save only to an OS-selected destination. Replace the selected path after a complete stream.
async function save(id,name) {
  if(!uuid.test(id) || typeof name!=='string' || name!==basename(name) || /[\\/:*?"<>|\0]/.test(name) || name.length>255)return 'invalid'
  const choice=await dialog.showSaveDialog(win,{defaultPath:join(app.getPath('downloads'),name)})
  if(choice.canceled || !choice.filePath)return 'cancelled'
  const temp=choice.filePath+'.'+randomUUID()+'.part'
  let created=false
  try {
    const response=await fetchOwner('/api/files/'+id+'/content')
    if(!response.ok || !response.body)return 'unavailable'
    const out=createWriteStream(temp,{flags:'wx',mode:0o600})
    out.once('open',()=>{created=true})
    await pipeline(response.body,out)
    if(out.bytesWritten!==Number(response.headers.get('content-length')))throw new Error()
    await rename(temp,choice.filePath)
    return 'saved'
  } catch {
    if(created)await unlink(temp).catch(()=>{})
    return 'failed'
  }
}

// The OS sees only a generic label. Reopening always asks the server for the current item.
function notify(id) {
  if(!reminders || typeof id!=='string' || !uuid.test(id) || notices.has(id) || !Notification.isSupported())return
  const toast=new Notification({title:'LittleCase',body:'收件箱有新内容'})
  notices.set(id,toast)
  toast.on('click',()=>{
    if(win?.isDestroyed() || !win)return
    if(win.isMinimized())win.restore()
    win.show()
    win.focus()
    win.webContents.send('open-item',id)
  })
  for(const event of ['close','failed'])toast.once(event,()=>notices.delete(id))
  toast.show()
}

// Keep system integration local, deny permission escalation and block all remote page loads.
function createWindow() {
  win=new BrowserWindow({
    width:1100,height:820,minWidth:320,minHeight:440,show:false,autoHideMenuBar:true,
    webPreferences:{
      preload:fileURLToPath(new URL('./preload.cjs',import.meta.url)),
      nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false
    }
  })
  win.removeMenu()
  setup=setupWindow(win)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.once('ready-to-show',()=>win.show())
  win.on('closed',()=>{win=null})
  win.loadURL(root).then(()=>{
    if(process.argv.includes('--manage')&&setup.available())void showManagement()
  })
}

if(!app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(()=>{
  app.on('second-instance',(_event,args)=>{
    if(win?.isMinimized())win.restore()
    win?.focus()
    if(win&&args.includes('--manage'))void showManagement()
  })
  trustSystem()
  settings=join(app.getPath('userData'),'notify.txt')
  reminders=existsSync(settings) && readFileSync(settings,'utf8')==='on'
  protocol.handle('littlecase',route)
  session.defaultSession.setPermissionRequestHandler((_web,_permission,callback)=>callback(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  action('instance',instance)
  action('setup',input=>setup.task(input))
  action('management',()=>showManagement())
  action('save',save)
  action('copy',text=>{
    if(typeof text!=='string'||text.length>100000)throw new Error('不支持复制')
    clipboard.writeText(text)
  })
  action('reminders',enabled=>{
    if(typeof enabled==='boolean') {
      writeFileSync(settings,enabled?'on':'off',{mode:0o600})
      reminders=enabled
    }
    return reminders
  })
  action('notify',notify)
  createWindow()
  app.on('activate',()=>{if(!win)createWindow()})
})
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()})
