import {useCallback,useEffect,useState} from 'react'
import {Icon,label,RoomDialog} from './RoomActions'
import './updates.css'

export type Release={
  phase:'idle'|'checking'|'empty'|'latest'|'offer'|'downloading'|'ready'|'installing'
  current:string;automatic:boolean;message:string;percent?:number
  offer?:{version:string;bytes:number;notes:string}
}

// Reuse the tray foreground event and let the main process enforce the daily interval.
export function useUpdates(online:boolean,owner:string){
  const [state,set]=useState<Release>()
  const command=useCallback(async(op:string)=>{
    try{const next=await window.littlecase?.release?.(op);if(next)set(next)}
    catch{set(prev=>prev&&{...prev,message:'更新服务暂时不可用'})}
  },[])
  useEffect(()=>{
    const host=window.littlecase
    const off=host?.onRelease?.(set)
    const show=()=>void command(online?'foreground':'status')
    const detach=host?.onPanelShow?.(show)
    show()
    return ()=>{off?.();detach?.()}
  },[online,owner,command])
  return {state,command}
}

// The user chooses both the download and the moment of restart.
export function UpdatePanel({state,command,close,dirty}:{
  state:Release;command:(op:string)=>void;close:()=>void;dirty:boolean
}){
  const {phase,current,automatic,message,offer,percent}=state
  const downloading=phase==='downloading',ready=phase==='ready'
  const busy=phase==='checking'||phase==='installing'||downloading
  const detail=phase==='checking'?'正在检查更新…':phase==='latest'?'已是最新版本':
    phase==='empty'?'尚未发布 Windows 更新':phase==='installing'?'正在安装…':downloading?'正在下载 · '+percent+'%':
    ready?'已校验 · 安装并重启':offer?'可下载 · '+(offer.bytes/1e6).toFixed(1)+' MB':''
  return <RoomDialog title="关于 LittleCase" message="" close={close}>
    <div className="lw-release">
      <div className="lw-release-line">
        <div><strong>LittleCase {current}</strong><div className="lw-small">Windows x64 · 稳定版</div></div>
        <button className="lw-round" {...label('检查更新')} disabled={busy||ready} onClick={()=>command('check')}><Icon name="retry"/></button>
      </div>
      {(detail||message)&&<div className="lw-release-offer">
        {offer&&<><strong>发现新版本 · {offer.version}</strong><p>{offer.notes}</p></>}
        {downloading&&<progress value={percent} max={100} aria-label="下载更新"/>}
        <div className="lw-release-line">
          <span role="status">{detail}</span>
          {offer&&phase==='offer'&&<button className="lw-round" {...label('下载更新')} onClick={()=>command('download')}><Icon name="down"/></button>}
          {downloading&&<button className="lw-round" {...label('取消下载')} onClick={()=>command('cancel')}><Icon name="stop"/></button>}
          {ready&&<button className="lw-round" {...label('安装并重启')} disabled={dirty} onClick={()=>command('install')}><Icon name="retry"/></button>}
        </div>
        {ready&&dirty&&<p className="lw-small">请先完成传输，处理未发送的内容后再重启。</p>}
        {message&&<p role="alert">{message}</p>}
      </div>}
      <label className="lw-release-line"><div>自动检查更新
        <div className="lw-small">{automatic?'回到前台时每天检查一次':'仅在手动检查时获取版本信息'}</div></div>
        <input type="checkbox" checked={automatic} disabled={busy} onChange={()=>command(automatic?'disable':'enable')}/>
      </label>
    </div>
  </RoomDialog>
}
