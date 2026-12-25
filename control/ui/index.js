import {root,ui,action,sections,el,icon,button,date,notice,heading,facts,sum,timeOf} from './common.js'
import {showAccess,synchronize,tick,resetTab} from './access.js'
import {showPage} from './pages.js'

let model,section='overview',offset=0,choice=null,opener=null,pendingClick=null
let busy=false,reading=null,lastRead=0,connected=false
let filterType='',filterResult='',logPage=0,openLog=''
const now=()=>Date.now()+offset
const bridge=window.consoleBridge
if(bridge.integrated)bridge.onUpdate(step=>{
  const stages={release:'正在核对新版服务端文件…',backup:'正在创建并校验离线备份…',
    switch:'正在切换收件箱版本…',check:'正在检查 HTTPS、数据库和设备授权…',rollback:'启动检查未通过，正在恢复原版本…'}
  if(Object.hasOwn(stages,step))notice(stages[step])
})

// Keep sensitive values in memory only. A disconnected window cannot submit actions using stale data.
function disconnected(){
  connected=false
  synchronize([])
  ui('identity').replaceChildren(icon('warn',15),'SSH 未连接')
  ui('service-state').textContent='连接中断'
  ui('nav').replaceChildren()
  ui('items').replaceChildren()
  ui('details').replaceChildren()
  ui('access').hidden=true
  ui('page').hidden=false
  ui('page').replaceChildren(el('div','empty',icon('lock',28),el('h3','','未能读取服务状态'),
    el('p','hint','请检查网络与本机 SSH 授权。中断前的操作可能已完成，重新连接后请先核对。'),
    button('重新连接','primary',()=>refresh(),'refresh')))
}

// Fetch one consistent state. Stale responses never replace a different filter or confirmation.
async function refresh(grant){
  if(reading)await reading
  const query={op:'status',filter:filterType,result:filterResult,page:logPage}
  reading=bridge.call(query)
  let state
  try { state=await reading } catch { state=null }
  reading=null
  if(choice||query.filter!==filterType||query.result!==filterResult||query.page!==logPage)return
  if(!state?.ok){disconnected();return}
  connected=true
  lastRead=Date.now()
  offset=state.checked-lastRead
  model=state
  logPage=state.current
  model.other=Math.max(0,model.capacity-model.free-model.db-sum(model.files)-sum(model.snapshots)-sum(model.extra)-(model.stage?.size||0))
  synchronize(model.codes,grant)
  render()
}

// Never retry a write after a connection loss. Always reread persisted results.
async function run(op,args,message){
  if(busy||!connected)return
  busy=true
  ui('shell').inert=true
  notice(op==='upgrade'?'正在备份并更新，收件箱会短暂断开。请保持管理窗口开启。':'正在处理，请稍候…')
  try {
    if(reading)await reading
    const result=await bridge.call({op,...args})
    if(!result) return disconnected()
    if(op==='activate'&&result.ok){
      resetTab()
      section='access'
    }
    await refresh(result.grant)
    notice(result.ok?message:result.error,!result.ok)
  } catch {disconnected()}
  finally {busy=false;ui('shell').inert=false}
}

// Reuse the approved navigation and switch real data views.
 function drawMenu(){
   if(!ui('nav').childElementCount){
     for(const [id,[label,mark]] of Object.entries(sections)){
       const link=button(label,'',()=>visit(id),mark)
       link.dataset.page=id
       ui('nav').append(link)
     }
   }
   for(const link of ui('nav').children){
     if(link.dataset.page===section)link.setAttribute('aria-current','page')
     else link.removeAttribute('aria-current')
   }
   const state=ui('service-state')
   state.className=model.running?'positive':'negative'
   state.replaceChildren(icon(model.running?'pulse':'stop',16),model.running?'服务运行中':'服务已停止')
 }

 // History is paged on the server. Refresh other sections when returning from a filtered history.
 function visit(next){
   if(busy||choice||!connected)return
   const previous=section
   section=next
   filterType='';filterResult='';openLog='';logPage=0
   if(section==='access')resetTab()
   notice()
   render()
   if(previous==='history'||section==='history'||Date.now()-lastRead>3000)refresh()
 }
 // Assign all server text through DOM nodes, including the instance name.
 function render(){
   if(!connected)return
   root.querySelector('.domain').textContent=new URL(model.origin).host
   ui('version').textContent=model.version?'服务端 '+model.version:'LittleCase'
   ui('identity').replaceChildren(icon('lock',15),'SSH 已连接')
   drawMenu()
   ui('page').dataset.section=section
   ui('page').hidden=section==='access'
   ui('access').hidden=section!=='access'
   ui('page').replaceChildren()
   root.querySelectorAll('[data-rebind]').forEach(item=>item.remove())
   ui('items').replaceChildren()
   ui('details').replaceChildren()
   const context={model,run,visit,now,confirmTask,render,section,compactEvent}
   if(section==='access')showAccess(context)
   else if(section==='history')historyPage()
   else showPage(context)
   if(bridge.integrated&&!model.paired&&model.running&&model.https){
     const connect=button('连接本机','primary',()=>confirmTask('将本机连接到收件箱？',
       '使用当前 SSH 授权为本机配对，其他设备保持不变。','确认连接',()=>run('bind',{},'已连接本机，可以返回收件箱。')))
     const box=el('div','spread notice',el('span','','本机尚未连接到收件箱。'),connect)
     if(section==='access')ui('access').prepend(box)
     else ui('page').prepend(box)
     box.dataset.rebind='1'
   }
 }
 // Describe the affected objects and keep keyboard focus inside the confirmation.
 function confirmTask(title,description,label,callback,{rows=[],danger=false}={}){
   if(busy)return
   pendingClick=callback
   choice={kind:'task'}
   opener=document.activeElement
   ui('confirm-title').textContent=title
   ui('impact').textContent=description
   ui('job-info').replaceChildren(...(rows.length?[facts(rows)]:[]))
   ui('approve').className=(danger?'destructive':'primary')+' cursor-interaction'
   ui('approve').textContent=label
   ui('confirm').hidden=false
   for(const child of root.querySelectorAll('.product > :not(.confirm)'))child.inert=true
   action('cancel').focus({preventScroll:true})
 }
 // 关闭确认时恢复原操作焦点。
 function clearConfirm(){
   if(busy)return
   choice=null
   pendingClick=null
   ui('job-info').replaceChildren()
   ui('approve').parentElement.hidden=false
   ui('confirm').hidden=true
   for(const child of root.querySelectorAll('[inert]'))child.inert=false
   if(opener?.isConnected)opener.focus({preventScroll:true})
   opener=null
 }
 // 状态页的最近操作可跳转到对应记录。
 function compactEvent(event){
   const item=button('','record-row',()=>{
     visit('history')
     openLog=event.id
     render()
   })
   item.append(el('span','hint',timeOf(event.at)),el('span','copy',el('strong','',event.title)),
     el('span','hint',event.actor),el('span','tag '+(event.result==='失败'?'bad':''),event.result),icon('arrow',14))
   return item
 }
 // 筛选条件仅用于管理查询，不保存收件箱内容。
 function filter(label,options,current,change){
   const select=el('select','cursor-interaction')
   select.setAttribute('aria-label',label)
   for(const [value,caption] of options)select.add(new Option(caption,value))
   select.value=current
   select.onchange=()=>{change(select.value);logPage=0;openLog='';refresh()}
   return el('label','',label,select)
 }
 // 每条记录给出对象、来源和操作后果，支持查看相关模块。
 function auditRow(event){
   const wrap=el('div','record')
   const opened=event.id===openLog
   const row=button('','record-row',()=>{
     openLog=opened?'':event.id
     render()
     ui('page').querySelector('[data-log="'+event.id+'"]')?.focus({preventScroll:true})
   })
   row.dataset.log=event.id
   row.setAttribute('aria-expanded',String(opened))
   row.append(el('span','iconbox',icon(sections[event.kind][1])),
     el('span','copy',el('strong','',event.title),el('span','hint',date(event.at,true)+' · '+event.actor)),
     el('span','tag '+(event.result==='失败'?'bad':''),event.result),icon('arrow',15))
   wrap.append(row)
   if(opened){
     wrap.append(el('div','record-body',facts([['分类',sections[event.kind][0]],['操作来源',event.actor]]),
       el('p','',event.detail),el('div','actions',button('查看'+sections[event.kind][0],'link',()=>visit(event.kind),'arrow'))))
   }
   return wrap
 }
 // 记录按时间倒序展示，筛选和翻页不影响授权或数据。
 function historyPage(){
   const page=ui('page')
   const content=model.events
   const pages=Math.max(1,Math.ceil(model.count/5))
   logPage=Math.min(pages-1,Math.max(0,logPage))
   heading(el('span','hint','共 '+model.count+' 条'))
   const kinds=Object.keys(sections).filter(k=>k!=='history').map(k=>[k,sections[k][0]])
   page.append(el('div','audit-tools',filter('分类',[['','全部分类'],...kinds],filterType,v=>filterType=v),
     filter('结果',[['','全部结果'],['成功','成功'],['失败','失败']],filterResult,v=>filterResult=v)))
   if(!content.length)page.append(el('div','empty',icon('log',29),el('h3','','没有符合条件的记录'),button('清除筛选','link',()=>visit('history'))))
   content.forEach(e=>page.append(auditRow(e)))
   if(pages>1){
     const prev=button('上一页','quiet',()=>{logPage--;openLog='';refresh()})
     const next=button('下一页','quiet',()=>{logPage++;openLog='';refresh()})
     prev.disabled=logPage===0
     next.disabled=logPage===pages-1
     page.append(el('div','spread pager',el('span','hint','第 '+(logPage+1)+' / '+pages+' 页'),el('div','inline',prev,next)))
   }
   page.append(el('p','notice hint','只记录管理操作与结果。配对码、设备凭据和收件箱正文不会写入记录。'))
 }

 action('cancel').onclick=clearConfirm
 if(bridge.integrated)ui('identity').parentElement.append(button('返回收件箱','quiet',()=>{
   if(!busy&&!choice)bridge.exit()
 }))
 action('approve').onclick=()=>{
   const commit=pendingClick
   clearConfirm()
   commit?.()
 }
 root.addEventListener('keydown',e=>{if(e.key==='Escape'&&choice)clearConfirm()})
 ui('identity').parentElement.append(button('刷新','link',()=>{
   if(!busy&&!choice){notice();refresh()}
 },'refresh'))
 setInterval(()=>{
   if(!connected||busy||choice||reading)return
   if(tick(model,now)&&section==='access')render()
   if(section==='access'&&Date.now()-lastRead>(model.codes.length?3500:12000))refresh()
   if(section==='overview'&&Date.now()-lastRead>20000)refresh()
 },1000)
 refresh()
