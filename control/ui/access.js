import { ui, action, el, icon, button, date, notice } from './common.js'
import { drawInvitation } from '../../web/src/pairingQR.ts'

const kinds={pc:'桌面端',phone:'手机端',browser:'浏览器'}
const grants=new Map()
let selected='',tab='active'

// Keep plaintext only for this window and only until the server removes the grant.
export function synchronize(codes,grant) {
  if(grant) {
    grants.set(grant.id,grant.code)
    tab='pending'
    selected=grant.id
  }
  for(const id of grants.keys()) if(!codes.some(c=>c.id===id)) grants.delete(id)
}

// Start a new visit on active devices.
export function resetTab() { tab='active';selected='' }

// Update the countdown between server reads.
export function tick(model,now) {
  const alive=model.codes.filter(c=>c.until>now())
  if(alive.length!==model.codes.length) {
    model.codes=alive
    synchronize(alive)
    return true
  }
  for(const node of ui('access').querySelectorAll('time')) {
    const code=alive.find(c=>c.id===node.dataset.countdown)
    if(code)node.textContent=remaining(code,now)
  }
  return false
}

 // 计时始终以实际截止时间为准。
 function remaining(c,now){
   const s=Math.max(0,Math.ceil((c.until-now())/1000))
   return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')
 }

// Match the supplied device and invitation panes against one authoritative server snapshot.
export function showAccess({model,run,confirmTask,render,now}){
 const {people,codes}=model
 const byId=id=>people.find(p=>p.id===id)
 const active=()=>people.filter(p=>!p.state)
 const own=c=>grants.has(c.id)
 const issue=()=>run('issue',{},'配对码已生成，只能使用一次。')
 // 进入当前视角有权查看的列表。
 function jump(where,id='',message=''){
   tab=where
   selected=id
   notice(message)
   render()
 }
 // 视图中的倒计时由同一个时钟更新。
 function timeNode(c){
   const node=el('time','',remaining(c,now))
   node.dataset.countdown=c.id
   return node
 }
 // 列表侧栏可在授权与待使用的码之间切换。
 function row(d){
   const pending=tab==='pending'
   const name=pending?(d.issuer==='admin'?'管理端生成':byId(d.issuer).name+' 生成'):d.name
   const side=el('span','supplement')
   if(pending)side.append(timeNode(d),' 后失效')
   else if(d.state)side.append(d.state+' · '+date(d.ended))
   else {
     const count=codes.filter(c=>c.issuer===d.id).length
     side.append(kinds[d.kind]+(count?' · '+count+' 个待用码':''))
   }
   const next=button('','item',()=>jump(tab,d.id))
   next.append(el('span','iconbox',icon(pending?'key':d.state?'revoke':d.kind,19)),el('span','rowbody',el('span','rowtitle',name),side),icon('arrow',15))
   next.setAttribute('aria-pressed',String(d.id===selected))
   next.dataset.record=d.id
   return next
 }
 // 仅展示各通道的授权期限，不由期限推断在线状态。
 function channel(marker,label,until){
   return el('div','channel',el('div','stamp',icon(marker),label),el('span','muted',date(until,true)+(until<=now()?' 已到期':' 到期')))
 }
 // 按授权范围展示设备详情，不展示收件箱正文。
 function deviceDetails(d){
   const box=ui('details')
   const pill=el('span','pill'+(d.state?' inactive':''),icon(d.state?'revoke':'check',13),d.state||'已授权')
   box.append(el('div','detail-head',el('h3','',d.name),pill),el('p','muted','配对于 '+date(d.created,true)))
   if(d.state){
     box.append(el('div','issue-box',el('div','stamp',icon('clock'),date(d.ended,true)+' '+d.state),el('p','muted','旧授权已失效。重新接入要使用新的配对码。')))
     box.append(el('div','actions',button('生成新配对码','quiet',issue,'plus')))
     return
   }
   const channels=el('div','channels',channel(d.kind,kinds[d.kind]+'收件箱',d.lease))
   if(d.tool)channels.append(channel('tool','同机 Agent 工具',d.tool))
   box.append(channels)
   const issued=codes.filter(c=>c.issuer===d.id)
   const value=el('dd','')
   if(issued.length)value.append(button(issued.length+' 个待使用','link',()=>jump('pending',issued[0].id)))
   else value.append('无')
   box.append(el('dl','meta',el('dt','','这台设备生成的配对码'),value))
   box.append(el('p','muted','活跃连接会自动续期。'+(d.tool?'撤销设备将同时断开本机工具。':'')))
   box.append(el('div','actions',button('撤销授权','danger quiet',()=>ask('one',d.id))))
 }
 // 管理员可以取消别处生成的邀请，但不能读取其配对码。
 function codeDetails(c){
   const box=ui('details')
   const issuer=c.issuer==='admin'?'VPS 管理端':byId(c.issuer).name
   const title=el('div','detail-head',el('h3','','一次性配对码'),el('span','timer',icon('clock'),timeNode(c),'后失效'))
   const info=el('div','issue-box')
   if(own(c)){
     const value=grants.get(c.id)
     const canvas=el('canvas','pairing')
     canvas.setAttribute('aria-label','配对二维码')
     drawInvitation(canvas,model.origin,value)
     info.append(el('p','muted','在 iPhone 上选择「扫码添加」或输入配对码'),canvas,el('code','',value))
   }else info.append(el('div','stamp',icon('lock'),'配对码仅在生成设备上显示'),el('p','muted','可在此作废这次邀请，发码设备的授权保持不变。'))
   const controls=el('div','actions')
   controls.append(button('作废配对码','danger quiet',()=>ask('code',c.id)))
   if(own(c)&&window.consoleBridge.integrated)controls.append(button('复制配对信息','quiet',async()=>{
     const ok=await window.consoleBridge.copy(grants.get(c.id),true)
     notice(ok?'已复制地址与配对码，仅发给自己的设备。':'复制失败，请重新操作。',!ok)
   },'copy'))
   if(own(c))controls.append(button('复制配对码','primary',async()=>{
     const ok=await window.consoleBridge.copy(grants.get(c.id))
     notice(ok?'配对码已复制。':'无法复制，请手动选择配对码。',!ok)
   },'copy'))
   box.append(title,el('p','muted',issuer+' · '+date(c.born,true)+' 生成'),info,controls)
 }
 // 空列表保留最短可用的下一步。
 function empty(title,sub,marker){
   ui('layout').classList.add('blank')
   ui('items').hidden=true
   ui('details').replaceChildren(el('div','empty',icon(marker,28),el('h3','',title),el('p','muted',sub)))
 }
 // 在确认前列出会失效的授权和未使用的配对码。
 function ask(kind,id){
   const target=byId(id)
   const pending=codes.filter(c=>c.issuer===id).length
   let title,scope
   if(kind==='all'){
     title='撤销所有设备授权？'
     scope='将断开 '+active().length+' 台设备及其工具，并作废全部 '+codes.length+' 个待使用的配对码。管理页仍可生成新码。收件箱内容和本地副本保留。'
   }else if(kind==='one'){
     title='撤销「'+target.name+'」的授权？'
     scope='该设备的所有会话'+(target.tool?'及同机 Agent 工具':'')+'将断开。'+(pending?'它生成的 '+pending+' 个待使用配对码也将失效。':'')+'其他已配对设备不受影响。重新接入要再次配对。'
   }else{
     title='作废这个配对码？'
     scope='该码将无法再用于连接新设备。现有设备授权和其他配对码不变。'
   }
   const [op,label,message]={
     all:['reset','撤销全部授权','全部设备授权和待用码已撤销。'],
     one:['revoke','确认撤销','设备授权已撤销。'],
     code:['cancel','确认作废','配对码已作废。']
   }[kind]
   confirmTask(title,scope,label,()=>run(op,{id},message),{danger:true})
 }
 const live=active(),past=people.filter(d=>d.state).sort((a,b)=>b.ended-a.ended)
 ui('issue').replaceChildren(icon('plus',18),'生成配对码')
 action('issue').onclick=issue
 action('all').onclick=()=>ask('all','')
 for(const key of ['active','pending','past'])action(key).onclick=()=>jump(key)
   ui('liveN').textContent=live.length
   ui('codeN').textContent=codes.length
   ui('pastN').textContent=past.length
   action('all').disabled=!live.length&&!codes.length
   for(const key of ['active','pending','past'])action(key).setAttribute('aria-pressed',String(tab===key))
   ui('items').replaceChildren()
   ui('details').replaceChildren()
   const entries=tab==='pending'?codes:tab==='past'?past:live
   if(!entries.length){
     if(tab==='active')empty('暂无已授权设备','生成配对码，连接你的第一台设备。','shield')
     if(tab==='pending')empty('暂无待使用配对码','管理页和已授权设备都可以生成配对码。','key')
     if(tab==='past')empty('暂无失效授权','已撤销或已过期的设备会显示在这里。','clock')
     return
   }
   const selectedItem=entries.find(d=>d.id===selected)||entries[0]
   selected=selectedItem.id
   ui('layout').classList.remove('blank')
   ui('items').hidden=false
   ui('items').replaceChildren(...entries.map(row))
   if(tab==='pending'){
     codeDetails(selectedItem)
     if(!model.running)ui('details').append(el('p','notice warn','请先启动收件箱服务，再使用配对码。'))
   }else deviceDetails(selectedItem)
 }
