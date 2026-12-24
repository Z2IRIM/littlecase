import { createInterface } from 'node:readline/promises'
import { stdin,stdout } from 'node:process'
import { address,connect,connection } from './vault.mjs'

// Read the short pairing code without echo or readline history.
async function hidden() {
  stdout.write('一次性配对码（输入不显示） ')
  stdin.setRawMode(true)
  let text=''
  try {
    for await(const chunk of stdin.iterator({destroyOnReturn:false})) {
      for (const c of chunk.toString()){
        if(c==='\r' || c==='\n')return text.trim()
        if(c==='\u0003')throw new Error()
        if(c==='\b'||c==='\u007f')text=text.slice(0,-1)
        else if(/[a-f0-9]/i.test(c) && text.length<64)text+=c
      }
    }
    throw new Error()
  } finally {stdin.setRawMode(false);stdin.pause();stdout.write('\n')}
}

// Confirm the target locally. Do not print device secrets or hand them to the model.
async function main() {
  if(!stdin.isTTY || !stdout.isTTY)throw new Error()
  let current
  try {current=connection()} catch {}
  if(current){
    stdout.write('当前实例 '+current.origin+'\n')
    if(!process.argv.includes('--replace')){
      const res=await fetch(current.origin+'/api/connection',{headers:{Authorization:'Bearer '+current.token},redirect:'error'})
      if(res.ok) { stdout.write('已连接。\n');return }
      if(res.status!==401)throw new Error()
    }
  }
  const reader=createInterface({input:stdin,output:stdout,historySize:0})
  let url,name
  try {
    url=address((await reader.question('HTTPS 服务地址 ')).trim())
    name=(await reader.question('设备名称 ')).trim()
  } finally {reader.close()}
  await connect(url,name,await hidden())
  stdout.write('已连接 LittleCase。\n')
}

main().catch(()=>{console.error('连接未完成，请检查实例证书、配对码及系统安全存储。');process.exitCode=1})
