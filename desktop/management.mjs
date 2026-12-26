import {WebContentsView,ipcMain,clipboard,app,dialog} from 'electron'
import {fileURLToPath} from 'node:url'
import {Setup,safeError} from './setup.mjs'

const commands=new Set(['status','issue','cancel','revoke','reset','policy','cleanup','start','restart','check'])
const entry=new URL('../control/ui/dist/index.html',import.meta.url)
let session,view,owner,changing=false

// A separate local renderer keeps privileged controls out of the inbox document.
function trusted(event){
  return view&&!view.webContents.isDestroyed()&&event.sender===view.webContents&&
    event.senderFrame===view.webContents.mainFrame&&event.senderFrame.url===entry.href
}

// Return to the live inbox without losing pending transfers, search terms or drafts.
function dismiss(){
  if(!view)return
  const old=view
  view=null
  const window=owner
  if(!window.isDestroyed()){
    window.contentView.removeChildView(old)
    window.emit('management-mode',false)
    window.webContents.send('management-closed')
    window.webContents.focus()
  }
  if(!old.webContents.isDestroyed())old.webContents.close()
  session.close()
}

// Resize the private child view with the host window, including narrow desktop layouts.
function resize(){
  if(!view)return
  const [width,height]=owner.getContentSize()
  const y=process.platform==='win32'?34:0
  view.setBounds({x:0,y,width,height:height-y})
}

// Display only the bundled console document in an ephemeral partition.
export async function showManagement(){
  if(!session?.available()||session.busy)return false
  if(view)return true
  const panel=new WebContentsView({webPreferences:{
    preload:fileURLToPath(new URL('../control/preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,
    nodeIntegration:false,webSecurity:true,devTools:false,partition:'littlecase-control',additionalArguments:['--lc-integrated']
  }})
  view=panel
  const page=panel.webContents
  page.setWindowOpenHandler(()=>({action:'deny'}))
  page.on('will-navigate',event=>event.preventDefault())
  page.on('will-attach-webview',event=>event.preventDefault())
  page.session.setPermissionCheckHandler(()=>false)
  page.session.setPermissionRequestHandler((_w,_p,done)=>done(false))
  page.once('render-process-gone',()=>{if(view===panel)dismiss()})
  owner.emit('management-mode',true)
  owner.contentView.addChildView(panel)
  resize()
  try{await page.loadURL(entry.href);page.focus();return true}
  catch{if(view===panel)dismiss();return false}
}

// Limit all management mutations to the active private view and pinned SSH channel.
ipcMain.handle('manage',async(event,request)=>{
  if(!trusted(event)||changing||!request||Object.getPrototypeOf(request)!==Object.prototype)return null
  if(!commands.has(request.op)&&!['upgrade','bind'].includes(request.op))return null
  if(Object.keys(request).some(k=>!['op','id','version','hours','mb','filter','result','page'].includes(k)))return null
  changing=request.op!=='status'
  try{
    if(request.op==='upgrade')return await session.upgrade(step=>{if(!event.sender.isDestroyed())event.sender.send('upgrade-progress',step)})
    if(request.op==='bind')return await session.bind()
    return await session.call(request)
  }catch(e){return safeError(e)}
  finally{if(request.op!=='status')changing=false}
})
ipcMain.handle('copy-grant',(event,code,full)=>{
  if(!trusted(event)||typeof code!=='string'||!/^[a-f0-9]{32}$/.test(code))return false
  return clipboard.writeText(full?JSON.stringify({littlecase:1,origin:session.profile.origin,code}):code)
    .then(()=>true,()=>false)
})
ipcMain.handle('exit-management',event=>{
  if(trusted(event)&&!changing)setImmediate(dismiss)
})

// Bind the privileged view to exactly one window and its existing local IPC gate.
export function setupWindow(window){
  owner=window
  session=new Setup({
    userData:app.getPath('userData'),readText:()=>clipboard.readText(),
    progress:step=>{if(!window.isDestroyed())window.webContents.send('setup-progress',step)},
    // Keep the selected private key path inside the privileged process.
    async chooseKey(){
      const result=await dialog.showOpenDialog(window,{title:'选择 SSH 私钥',properties:['openFile']})
      if(!result.canceled)return result.filePaths[0]
    }
  })
  window.on('resize',resize)
  window.on('close',event=>{
    if(changing||session.busy)event.preventDefault()
  })
  window.on('closed',()=>{dismiss();session.close()})
  return session
}
