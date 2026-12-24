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

// Create both channels at the same time; normal project and session switches need no pairing.
export async function connect(url,name,code) {
  const origin=address(url)
  const res=await fetch(origin+'/api/pair',{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:'native',name,code}),signal:AbortSignal.timeout(15000)
  })
  if(!res.ok)throw new Error('设备配对失败，请核对一次性配对码')
  const {device,credentials}=await res.json()
  if(!device?.id || !['owner','tool'].every(k=>/^[\w-]{43}$/.test(credentials?.[k])))throw new Error('配对结果无效')
  for(const slot of ['owner','tool'])secure(slot,{origin,device,token:credentials[slot]})
  return {origin,device}
}
