import {app,screen,Tray,Menu,nativeImage} from 'electron'
import {fileURLToPath} from 'node:url'

// Keep the panel in logical display pixels, including negative secondary monitor coordinates.
export function panelBounds({bounds,workArea:w},icon){
  const margin=10
  const known=icon.width>0
  const cx=icon.x+icon.width/2,cy=icon.y+icon.height/2
  const upper=known?cy<bounds.y+bounds.height/2:w.y>bounds.y
  const nearLeft=known?cx<bounds.x+bounds.width/2:w.x>bounds.x
  // Auto-hidden taskbars may not subtract their height from workArea.
  const topEdge=known&&icon.y<=bounds.y+12?Math.max(w.y,icon.y+icon.height):w.y
  const bottomEdge=known&&icon.y+icon.height>=bounds.y+bounds.height-12?Math.min(w.y+w.height,icon.y):w.y+w.height
  const width=Math.min(472,w.width-2*margin)
  const height=Math.min(708,bottomEdge-topEdge-2*margin)
  const x=nearLeft?w.x+margin:w.x+w.width-width-margin
  const y=upper?topEdge+margin:bottomEdge-height-margin
  return {x,y,width,height}
}

// Only the paired Windows inbox is a flyout. Setup and management retain a taskbar window.
export function createPanel(win){
  const icon=nativeImage.createFromPath(fileURLToPath(new URL('../ios/App/Assets.xcassets/AppIcon.appiconset/LittleCase.png',import.meta.url)))
  const tray=new Tray(icon.resize({width:32,height:32}))
  let inbox=false,managing=false,pinned=false,quitting=false,choosing=false
  let blurTimer,lastBlur=0
  let normal=win.getBounds()
  const active=()=>inbox&&!managing

  // Re-evaluate the notification area on every invocation, also after moving the taskbar.
  function locate(clicked){
    if(!active()||win.isDestroyed())return
    const anchor=clicked?.width?clicked:tray.getBounds()
    const display=anchor.width?screen.getDisplayMatching(anchor):screen.getPrimaryDisplay()
    const bounds=panelBounds(display,anchor)
    win.setBounds(bounds)
    const center=display.workArea.y+display.workArea.height/2
    win.webContents.send('panel-edge',bounds.y+bounds.height/2<center?'top':'bottom')
  }

  // Do not unload the renderer on hide. Uploads, drafts, scroll anchors and the viewer stay alive.
  function hide(){
    clearTimeout(blurTimer)
    if(active()&&!win.isDestroyed())win.hide()
  }
  // Tray click bounds may be available even when the overflow area has just closed.
  function show(clicked){
    clearTimeout(blurTimer)
    if(win.isDestroyed())return
    if(win.isMinimized())win.restore()
    locate(clicked)
    win.show()
    win.focus()
  }
  // Keep explicit quit distinct from hiding the panel or returning from the console.
  function mode(next,admin=managing){
    const before=active()
    inbox=next
    managing=admin
    if(!inbox)pinned=false
    if(active()===before)return
    clearTimeout(blurTimer)
    if(active()){
      if(win.isMaximized())win.unmaximize()
      normal=win.getBounds()
      win.setMinimumSize(1,1)
      win.setResizable(false)
      win.setSkipTaskbar(true)
      win.setAlwaysOnTop(pinned)
      locate()
    }else{
      win.setAlwaysOnTop(false)
      win.setSkipTaskbar(false)
      win.setResizable(true)
      win.setMinimumSize(320,440)
      win.setBounds(normal)
      if(!win.isVisible())win.show()
    }
  }
  // The admin view reserves the same native window, with its regular bounds restored.
  function consoleMode(on){
    mode(inbox,on)
    win.webContents.send('panel-management',on)
  }
  // Defer blur until a click on the tray or a native file dialog has been distinguished.
  function blur(){
    clearTimeout(blurTimer)
    if(!active()||pinned||choosing)return
    blurTimer=setTimeout(()=>{
      if(!win.isDestroyed()&&win.isVisible()&&!win.isFocused()&&win.isEnabled()&&!pinned&&!choosing&&active()){
        lastBlur=Date.now()
        hide()
      }
    },150)
  }
  // The renderer can request only these operations on its own window.
  function command(name){
    switch(name){
      case 'room':mode(true);return pinned
      case 'setup':mode(false);break
      case 'pin':if(active()){pinned=!pinned;win.setAlwaysOnTop(pinned)}return pinned
      case 'hide':hide();break
      case 'minimize':if(!active())win.minimize();break
      case 'maximize':if(!active()){if(win.isMaximized())win.unmaximize();else win.maximize()}break
      case 'close':win.close();break
      case 'picking':choosing=true;clearTimeout(blurTimer);break
      case 'picked':choosing=false;break
      default:throw new Error('不支持的窗口操作')
    }
  }
  // Only an explicit quit closes the resident application.
  function quit(){
    quitting=true
    app.quit()
  }
  tray.setToolTip('LittleCase')
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'打开 LittleCase',click:()=>show()},{type:'separator'},{label:'退出 LittleCase',click:quit}
  ]))
  tray.on('click',(_event,bounds)=>{
    if(active()&&win.isVisible())hide()
    else if(Date.now()-lastBlur>200){
      const anchor=bounds?.width?bounds:tray.getBounds()
      show(anchor.width?anchor:{...screen.getCursorScreenPoint(),width:1,height:1})
    }
    lastBlur=0
  })
  const exiting=()=>{quitting=true}
  app.on('before-quit',exiting)
  win.on('close',event=>{
    if(active()&&!quitting){event.preventDefault();hide()}
    if(event.defaultPrevented)quitting=false
  })
  win.on('blur',blur)
  win.on('focus',()=>{clearTimeout(blurTimer);choosing=false})
  win.on('show',()=>{if(active())win.webContents.send('panel-show')})
  win.on('management-mode',consoleMode)
  screen.on('display-metrics-changed',locate)
  screen.on('display-removed',locate)
  win.once('closed',()=>{
    clearTimeout(blurTimer)
    app.removeListener('before-quit',exiting)
    screen.removeListener('display-metrics-changed',locate)
    screen.removeListener('display-removed',locate)
    tray.destroy()
  })
  return {command,show}
}
