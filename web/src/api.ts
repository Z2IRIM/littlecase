export type Device = { id:string; name:string; created:number }
export type Policy = { hours:number; mb:number; version:number }
export type Session = { id:string; name:string; policy:Policy; devices:Device[]; revision:number; now:number; pending?:string[] }
export type Stored = { id:string; name:string; bytes:number; mime:string; thumbnail?:boolean; created:number; expires:number; state:'ready'|'expired'|'missing' }
export type Attachment = Stored | { name:string; state:'missing'; id?:undefined }
export type Filters = { query:string; source:string; type:string; category:string }
export type Field = {
  id:string; label:string; type:'text'|'single'|'multi'; options?:string[]
  initial?:string|string[]; required?:boolean
}
export type Values = Record<string,string|string[]>
export type Chart = {
  title:string; unit:string; range:string; labels:string[]; style:'line'|'bar'|'table'
  series:{name:string; values:(number|null)[]}[]
}
export const types = {
  file:'文件', text:'剪贴板', message:'消息', report:'报告', form:'交互表单', question:'问答',
  notification:'通知', progress:'进度', chart:'图表'
}
export type Item = {
  id:string; seq:number; category:string; title:string; type:keyof typeof types; source:string; deviceId?:string; created:number
  text?:string; file?:Stored; summary?:string; attachments?:Attachment[]; task?:string; project?:string
  verified?:string[]; unverified?:string[]; chart?:Chart; fields?:Field[]; result?:Values
  status?:'open'|'submitted'|'received'|'cancelled'
}
export type Page = { items:Item[]; total:number; anchor:number; sources:string[]; next:number|null; revision:number; now:number }
export type Receipt = { id:string; type:string; created:number }
export type Notice = (message:string)=>void

// Propagate a failed authenticated request to the single connection boundary.
export function disconnected() {
  window.dispatchEvent(new Event('device-expired'))
}

// Never put search terms or submitted text into the URL.
export async function api<T>(path:string, body?:unknown, method=body===undefined?'GET':'POST'):Promise<T> {
  let res:Response
  try {
    res = await fetch('/api/'+path,{
      method,cache:'no-store',redirect:'error',
      ...(body===undefined ? {} : {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    })
  } catch { throw new Error('无法连接服务，请检查网络') }
  if (res.status===401) disconnected()
  const value = await res.json().catch(()=>null)
  if (!res.ok || !value) throw new Error(value?.message || '无法取得服务结果')
  return value
}

// Reconcile an uncertain write before offering a manual retry.
export async function receipt(op:string) {
  return (await api<{saved:Receipt|null}>('operations/'+op)).saved
}

// Show decimal file sizes without rounding small files down to zero.
export function size(bytes:number) {
  return bytes>=1e6 ? +(bytes/1e6).toFixed(2)+' MB' : bytes>=1000 ? +(bytes/1000).toFixed(1)+' KB' : bytes+' B'
}

// Always display expiry in the reader's local time.
export function stamp(ms:number) {
  return new Date(ms).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
}

// Reserve narrow list space for same-day time or a date.
export function shortTime(ms:number) {
  const d = new Date(ms)
  if (d.toDateString()===new Date().toDateString()) return d.toTimeString().slice(0,5)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate()-1)
  return d.toDateString()===yesterday.toDateString() ? '昨天' : (d.getMonth()+1)+'月'+d.getDate()+'日'
}

// Copy only on an explicit click and wait for the operating system to acknowledge it.
export async function copyText(text:string,notice:Notice) {
  try {
    if (window.littlecase) await window.littlecase.copy(text)
    else await navigator.clipboard.writeText(text)
    notice('已复制')
    return true
  }
  catch { notice('无法访问剪贴板，请选择原文手动复制');return false }
}
