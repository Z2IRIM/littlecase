import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { join,isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const profile=process.env.LC_PROFILE_DIR || join(homedir(),'AppData','Local','LittleCase')
const windowsScript=String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::ReadLine())
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ($env:LC_VAULT_ACTION -eq 'seal') {
  $result = [Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)
} else {
  $result = [Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,$scope)
}
[Console]::Write([Convert]::ToBase64String($result))
`

// Transfer private data through pipes, never in command arguments, URLs or logs.
function invoke(exe,args,bytes,action) {
  const child=spawnSync(exe,args,{
    windowsHide:true,input:bytes,timeout:30000,maxBuffer:65536,
    env:{...process.env,LC_VAULT_ACTION:action}
  })
  if(child.status!==0)throw new Error('系统凭据存储不可用')
  return child.stdout
}

// DPAPI ciphertext is local to this OS account. Write the device record atomically.
function windows(slot,data) {
  if(!isAbsolute(profile))throw new Error('请使用绝对目录')
  const file=join(profile,slot+'.bin')
  if(!data && !existsSync(file))return null
  const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const input=(data || readFileSync(file)).toString('base64')
  const bytes=Buffer.from(invoke(exe,['-NonInteractive','-NoProfile','-Command',windowsScript],input+'\n',data?'seal':'open').toString(),'base64')
  if(!data) return bytes
  mkdirSync(profile,{recursive:true,mode:0o700})
  const pending=join(profile,randomUUID()+'.pending')
  writeFileSync(pending,bytes,{flag:'wx',mode:0o600})
  renameSync(pending,file)
}

// Development builds can run the Swift source. A packaged build may supply the compiled helper.
function mac(slot,data) {
  const helper=fileURLToPath(new URL('./littlecase-keychain',import.meta.url))
  const swift=fileURLToPath(new URL('./keychain.swift',import.meta.url))
  const args=[data?'save':'read',slot]
  const result=existsSync(helper)?invoke(helper,args,data):invoke('/usr/bin/xcrun',['swift',swift,...args],data)
  return result.length?result:null
}

// Separate owner and tool reads so MCP never loads the owner's full grant.
function secure(slot,value) {
  if(!['owner','tool'].includes(slot))throw new Error('无效的设备通道')
  const data=value && Buffer.from(JSON.stringify(value))
  const bytes=process.platform==='win32'?windows(slot,data):process.platform==='darwin'?mac(slot,data):null
  if(!['win32','darwin'].includes(process.platform))throw new Error('此系统尚未支持 LittleCase 安全存储')
  return bytes && JSON.parse(bytes.toString())
}

// Accept only a bare HTTPS origin. Refuse credential-bearing URLs and redirects.
export function address(value) {
  const url=new URL(value)
  if(url.protocol!=='https:' || url.href!==url.origin+'/')throw new Error('请输入 HTTPS 服务根地址')
  return url.origin
}

// Load the selected channel only when needed.
export function connection(slot='tool') {
  const row=secure(slot)
  if(!row)throw new Error('请先连接 LittleCase 设备')
  address(row.origin)
  return row
}

// Only locally defined messages of this type may cross the desktop bridge.
export class PairingError extends Error {}

// Distinguish rejected invitations from proxy errors without copying upstream response text.
function rejected(status) {
  if(status===403)return '配对码无效、已使用或已过期。请生成新码，在 5 分钟内仅用于这台设备。'
  if(status===429)return '配对请求过于频繁，请稍后再试。'
  if(status===422)return '请检查设备名称，使用 1 至 60 个字符。'
  if(status===404 || status===421)return '未找到 LittleCase 配对接口，请核对 HTTPS 服务根地址。'
  return '服务拒绝了配对请求（HTTP '+status+'），请检查服务状态。'
}

// Create both channels at the same time; normal project and session switches need no pairing.
export async function connect(url,name,code) {
  let origin
  try { origin=address(url) }
  catch { throw new PairingError('请输入以 https:// 开头的服务根地址，不要附带路径或查询参数。') }
  if(typeof code!=='string'||!/^[0-9a-f]{32}$/i.test(code))
    throw new PairingError('配对码格式不正确，请复制完整的 32 位一次性配对码。')
  const res=await fetch(origin+'/api/pair',{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:'native',name,code}),signal:AbortSignal.timeout(15000)
  })
  if(!res.ok)throw new PairingError(rejected(res.status))
  const {device,credentials}=await res.json().catch(()=>null) ?? {}
  if(!device?.id || !['owner','tool'].every(k=>/^[\w-]{43}$/.test(credentials?.[k])))
    throw new PairingError('没有收到有效的配对结果，请核对服务地址和设备授权记录。')
  try {
    for(const slot of ['owner','tool'])secure(slot,{origin,device,token:credentials[slot]})
  } catch {
    throw new PairingError('服务已授权，但本机未能保存完整凭据。请检查系统凭据存储，并在设备管理中核对此次授权。')
  }
  return {origin,device}
}
