import {useState,type FormEvent} from 'react'
import {api} from './api'
import {mark} from './marks'

// A pasted invitation is inspected locally. Submit to its visible origin only after confirmation.
export function ConnectDesktop({ready,recover}:{ready:()=>void;recover:()=>void}){
  const [mode,setMode]=useState<'choose'|'manual'|'confirm'>('choose')
  const [origin,setOrigin]=useState('')
  const [code,setCode]=useState('')
  const [name,setName]=useState(navigator.platform.startsWith('Mac')?'我的 Mac':'Windows 电脑')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState<SetupResult>()
  // Read only the recognized payload from the operating-system clipboard.
  async function paste(){
    setBusy(true);setError('');setResult(undefined)
    try{
      const info=await window.littlecase!.setup({op:'paste'})
      if(!info.ok){setError(info.error!);return}
      setOrigin(info.origin!);setCode(info.code!);setMode('confirm')
    }finally{setBusy(false)}
  }
  // This probe never submits a grant.
  async function inspect(){
    setBusy(true)
    try{setResult(await window.littlecase!.setup({op:'diagnose',origin:origin.trim()}))}
    finally{setBusy(false)}
  }
  // Failed pairing is never replayed automatically.
  async function submit(e:FormEvent){
    e.preventDefault()
    if(busy)return
    setBusy(true);setError('');setResult(undefined)
    try{
      await api('pair',{origin:origin.trim(),code:code.trim(),name:name.trim()})
      setCode('');ready()
    }catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }
  return <div className="setup-stack">
    <div><h2>{mode==='confirm'?'确认连接':'连接已有收件箱'}</h2>
      <p>{mode==='confirm'?'确认服务地址属于你。连接后，这台电脑可以收发整个收件箱的内容。':'在已连接的设备中选择「设备管理 → 添加设备」，或从服务管理端生成配对码。'}</p></div>
    {mode!=='confirm'&&<button className={mode==='choose'?'lc-blue':'lc-outline'} disabled={busy} onClick={paste}>{mark('text')}粘贴配对信息</button>}
    {mode==='choose'?<>
      <button className="lc-outline" disabled={busy} onClick={()=>{setError('');setMode('manual')}}>手动输入地址和配对码</button>
      <button className="lc-plain" onClick={recover}>{mark('key')}通过 SSH 恢复管理权限</button>
    </>:<form className="setup-stack" onSubmit={submit}>
      {mode==='confirm'?<div className="setup-note">HTTPS 服务地址<strong>{origin}</strong></div>:
        <label>HTTPS 服务地址<input type="text" name="origin" required autoComplete="off" inputMode="url" placeholder="https://inbox.example.com"
          value={origin} onChange={e=>{setOrigin(e.target.value);setResult(undefined);setCode('')}}/></label>}
      <label>本机名称<input type="text" name="name" maxLength={60} required value={name} onChange={e=>setName(e.target.value)}/></label>
      {mode==='manual'&&<label>一次性配对码<input type="password" name="code" value={code} onChange={e=>setCode(e.target.value)} required maxLength={64} autoComplete="one-time-code"/>
        <small>每台设备用一个新码，5 分钟内有效。二维码与文字码共用一次机会。</small></label>}
      <div className="setup-actions">
        {mode==='confirm'&&<button type="button" className="lc-plain" disabled={busy} onClick={()=>{setCode('');setMode('choose');setError('');setResult(undefined)}}>重新粘贴</button>}
        <button type="button" className="lc-outline" disabled={!origin||busy} onClick={inspect}>检查连接</button>
        <button type="submit" className="lc-blue" disabled={busy}>{busy?'正在连接…':mode==='confirm'?'确认连接':'连接'}</button>
      </div>
    </form>}
    {error&&<div className="setup-error" role="alert">{error}</div>}
    {result&&<div className={result.ok?'setup-note':'setup-error'} role="status">{result.ok?
      (result.fake?'检测到 Fake IP，域名和 HTTPS 校验通过。':'域名和 HTTPS 校验通过。')+'服务可达，匿名接口按预期返回 401。配对码未提交。':result.error}</div>}
  </div>
}
