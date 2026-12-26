import { readFileSync } from 'node:fs'
import { application } from './http.mjs'
import { appleTransport,notificationPublisher } from './push.mjs'

process.umask(0o077)
const { LC_DATA:data, LC_ORIGIN:origin, LC_TLS_KEY, LC_TLS_CERT, LC_BIND } = process.env
try {
  const { server } = application({
    data, origin, key:readFileSync(LC_TLS_KEY), cert:readFileSync(LC_TLS_CERT),
    push:appleTransport(process.env), publisher:notificationPublisher(process.env), web:process.env.LC_WEB==='1'
  })
  server.on('error',()=>{
    console.error('服务启动失败，请检查绑定地址和端口')
    process.exit(1)
  })
  server.listen(Number(new URL(origin).port || 443), LC_BIND || 'localhost',()=>console.log('LittleCase HTTPS 服务已启动'))
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
    server.close()
    server.closeAllConnections()
  })
} catch {
  console.error('无法启动，请检查实例初始化、HTTPS 地址、证书及数据目录状态')
  process.exit(1)
}
