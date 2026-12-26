import {ui,el,icon,button,date,notice,heading,subheading,minute,unitHour,format,timeOf,sum,policyText,sections} from './common.js'

let draft=null

// Render management pages from the latest checked state.
export function showPage({model,run,visit,now,confirmTask,render,section,compactEvent}) {
 const {codes}=model
 const active=()=>model.people.filter(p=>!p.state)
 const available=()=>model.free
 const validFiles=(files=model.files)=>files.filter(f=>f.until>now())
 const dueFiles=()=>model.files.filter(f=>f.until<=now())
 const sizeOfData=()=>sum(model.files)+model.db

 // Ask before interrupting the live service.
 function restartApp(){
   const action=model.running?'重启':'启动'
   confirmTask(action+'收件箱服务？',model.running?'收发会短暂中断，正在上传的文件可能需要重新发送。':'启动后，仍有效的设备可以重新连接。',action+'服务',
     ()=>run(model.running?'restart':'start',{},'服务已'+action+'，HTTPS 入口已复核。'))
 }
 // Probe the real local HTTPS endpoint and re-read the database.
 function checkHealth(){run('check',{},'已重新检查服务。')}
 // Flag the first failed probe before showing uptime.
 function health(){
   if(!model.running)return {text:'收件箱服务已停止',note:'管理连接正常，设备暂时无法收发。',cls:'problem',icon:'stop'}
   if(!model.https||!model.integrity)return {text:'服务检查异常',note:'请复核 HTTPS 入口和数据库状态。',cls:'problem',icon:'warn'}
   if(model.fault)return {text:'有到期文件待处理',note:'已停止下载，仍需复核磁盘占用。',cls:'attention',icon:'warn'}
   const mins=Math.max(0,Math.floor((now()-model.started)/minute))
   const up=mins>=1440?Math.floor(mins/1440)+' 天 '+Math.floor(mins/60)%24+' 小时':mins>=60?Math.floor(mins/60)+' 小时 '+mins%60+' 分钟':mins?mins+' 分钟':'不到 1 分钟'
   return {text:'服务运行正常',note:'已连续运行 '+up,cls:'',icon:'check'}
 }
 // 显示一项检查值及其实际含义。
 function spec(mark,name,value,css=''){
   return el('div','spread spec',el('span','item-main',icon(mark),name),el('span',css,value))
 }
 // 从状态页直接查看关联模块。
 function shortcut(id,label,detail){
   const node=button('','',()=>visit(id))
   node.append(el('span','spread',el('span','tile-label',icon(sections[id][1]),label),icon('arrow',15)),el('strong','',detail))
   return node
 }
 // 首页引用同一份存储、服务、配对和操作数据。
 function overviewPage(){
   const page=ui('page')
   const result=health()
   const good=model.running
   heading(el('span','hint',timeOf(model.checked)+' 检查'),button('重新检查','quiet',checkHealth,'refresh'))
   const fix=good&&result.cls==='attention'?button('查看问题','quiet',()=>visit('disk'),'arrow'):button(good?'重启服务':'启动服务',good?'quiet':'primary',restartApp,good?'refresh':'stop')
   const iconBox=el('span','status-icon',icon(result.icon,24))
   const copy=el('div','copy',el('h3','',result.text),el('p','hint',result.note))
   const banner=el('div','overview-head '+result.cls,el('div','item-main',iconBox,copy),fix)
   const specs=el('div','specs',
     spec('lock','HTTPS 入口',model.https?'证书有效':'服务不可用',model.https?'positive':'negative'),
     spec('storage','SQLite 数据库',model.integrity?'快速检查通过':'检查异常',model.integrity?'positive':'negative'),
     spec('server','应用容器',good?'运行中':'已停止',good?'':'negative'),
     spec('clean','到期清理',!good?'已暂停':model.fault?'需要复核':'每 15 秒检查',model.fault?'warning':''))
   page.append(banner,specs)
   if(window.consoleBridge.integrated){
     const canUpdate=['0.2.0','0.3.0','0.4.0','0.5.0','0.6.0','0.7.0','0.8.0','0.9.0'].includes(model.version)&&model.version!==model.availableVersion
     const update=button('更新','primary',()=>confirmTask('更新服务端？',
       '收发会短暂中断。启动检查失败时自动回退程序版本，收件箱数据保留在原处。','开始更新',
       ()=>run('upgrade',{},'已更新服务端并完成校验。'),
       {rows:[['当前版本',model.version],['目标版本',model.availableVersion],['已有授权','保留']]}))
     update.disabled=!good||!model.https||!model.integrity
     const label=canUpdate?'可更新至 '+model.availableVersion:model.version===model.availableVersion?'与客户端内置版本一致':'请核对客户端与服务端版本'
     page.append(el('div','spread spec',el('span','copy',el('strong','','服务端 '+(model.version||'版本未知')),el('span','hint',label)),
       canUpdate?update:el('span','hint',model.web?'网页客户端已启用':'仅开放 API')))
   }
   page.append(subheading('磁盘使用',button('管理存储','link',()=>visit('disk'))))
   showDisk(page,true)
   page.append(el('div','overview-links',
     shortcut('access','已授权设备',active().length+' 台 · '+codes.length+' 个待用码'),
     shortcut('rules','文件规则',policyText(model.policy))))
   page.append(subheading('最近操作',button('全部记录','link',()=>visit('history'))))
   if(!model.events.length)page.append(el('p','hint','暂无操作记录'))
   model.events.slice(0,2).forEach(event=>page.append(compactEvent(event)))
 }
 // 使用统一的容量口径，磁盘分段与图例来自同一组数据。
 function showDisk(page,compact=false){
   const free=available()
   const parts=[
     ['有效原件',sum(validFiles()),'a'],['数据库',model.db,'b'],['待清理',sum(dueFiles()),'d'],
     ['其他占用',model.other,'e'],['可用',free,'f']
   ]
   const condensed=[['当前实例',sizeOfData(),'a'],['其他占用',model.other,'e'],['可用',free,'f']]
   const track=el('div','disk')
   track.setAttribute('role','img')
   const legend=el('div','inline legend')
   const visible=(compact?condensed:parts).filter(p=>p[1]>0)
   track.setAttribute('aria-label',visible.map(p=>p[0]+' '+format(p[1])).join('，'))
   for(const [label,size,color] of visible){
     const segment=el('span',''),swatch=el('span','swatch')
     swatch.style.background=segment.style.background='var(--storage-'+color+')'
     segment.style.width=(size/model.capacity*100)+'%'
     track.append(segment)
     legend.append(el('span','inline',swatch,label+(compact?'':' '+format(size))))
   }
   page.append(el('div','spread',el('div','disk-label',el('span','metric',format(model.capacity-free)),el('span','hint','已用 / '+format(model.capacity))),el('span','hint','可用 '+format(free))),track,legend)
 }

 // Expiry never removes item history.
 function cleanupJob(){
   const due=dueFiles()
   const description=(model.running?'会短暂停止收件箱服务。':'')+'仅清理已到期原件，保留有效原件和历史条目。'
   confirmTask('复核并清理到期原件？',description,'开始复核',()=>run('cleanup',{},'已完成复核与清理。'),
     {rows:[['待清理原件',sum(due,'count')+' 份'],['预计释放',format(sum(due))]]})
 }
 // 按当前实例展示原件和到期清理状态。
 function diskPage(){
   const page=ui('page'),files=validFiles(),due=dueFiles()
   heading(button('复核并清理','quiet',cleanupJob,'clean'))
   showDisk(page)
   if(model.fault)page.append(el('div','notice bad','上次清理未完成，已过期且无法再下载。解除占用后可重新复核。'))
   if(model.missing)page.append(el('div','notice bad',model.missing+' 份有效期内的原件缺失，请检查存储。'))
   page.append(subheading('当前实例',el('span','hint',format(sizeOfData()))))
   for(const label of ['普通文件','Agent 附件']){
     const list=files.filter(f=>f.type===label)
     page.append(spec(label==='普通文件'?'file':'tool',label,sum(list,'count')+' 份 · '+format(sum(list))))
   }
   page.append(spec('clock',model.fault?'到期未清理':'到期原件',sum(due,'count')+' 份 · '+format(sum(due)),due.length?'warning':''),
     spec('storage','数据库与记录',format(model.db)))
   const first=files.length?date(Math.min(...files.map(f=>f.until)),true):'暂无'
   page.append(el('div','notice',el('div','spread',el('span','','下次原件到期'),el('span','',first)),
     el('p','hint',model.running?'服务每 15 秒复核到期原件。':'应用已停止，重新启动时复核到期文件。')))
 }
 // 规则编辑展示当前生效值、修改草稿及同一文件在新旧规则下的区别。
 function policyPage(){
   const page=ui('page')
   heading(el('span','hint',model.updated?'上次保存 '+date(model.updated,true):'当前生效'))
   const policy=model.policy
   if(!draft||draft.version!==policy.version)draft={version:policy.version,hours:String(policy.hours),mb:String(policy.mb)}
   const fields=el('div','policy-form')
   const form=el('div','')
   form.setAttribute('role','group')
   form.setAttribute('aria-label','修改上传规则')
   const error=el('div','field-error')
   error.setAttribute('role','alert')
   const start=now()
   const sample=el('div','policy-sample')
   const revert=button('还原当前值','quiet',()=>{draft=null;notice();render()})
   const save=button('保存规则','primary',saveRules)
   const inputs={}
   for(const [field,title,unit] of [['hours','原件保留时间','小时'],['mb','单个文件上限','MB']]){
     const input=el('input','')
     input.type='number'
     input.name=field
     input.inputMode='numeric'
     input.required=true
     input.min='1'
     input.step='1'
     input.setAttribute('aria-label',title)
     input.value=draft[field]
     inputs[field]=input
     input.oninput=()=>{draft[field]=input.value;notice();showChange()}
     fields.append(el('label','input-set',title,el('span','number-box',input,el('span','',unit))))
   }
   // 保留服务端正整数与时间范围校验，草稿不会影响其他视图。
   function showChange(){
     const hours=inputs.hours.valueAsNumber,mb=inputs.mb.valueAsNumber
     const validH=Number.isSafeInteger(hours)&&hours>0&&start+hours*unitHour<8.64e15
     const validM=Number.isSafeInteger(mb)&&mb>0&&Number.isSafeInteger(mb*1000000)
     const changed=hours!==policy.hours||mb!==policy.mb
     const valid=validH&&validM
     inputs.hours.setAttribute('aria-invalid',String(!validH))
     inputs.mb.setAttribute('aria-invalid',String(!validM))
     error.hidden=valid
     error.textContent=valid?'':'保留时间和文件上限都需要填写有效的正整数。'
     save.disabled=!valid||!changed
     revert.disabled=!changed
     const size=Math.min(policy.mb,80)
     const oldUntil=start+policy.hours*unitHour
     const newer=mb<size?'超出新上限，无法上传':date(start+hours*unitHour,true)+' 到期'
     sample.replaceChildren(el('h4','','以 '+size+' MB 文件为例'),
       el('p','hint','假设两份文件都在 '+date(start,true)+' 上传完成。'),
       el('div','spread',el('span','','保存前开始上传'),el('span','',date(oldUntil,true)+' 到期')),
       el('div','spread',el('span','','保存后开始上传'),el('strong',valid&&mb<size?'warning':'tint',valid?newer:'等待有效输入')))
     return {valid,changed,hours,mb}
   }
   // 按回车与点击保存执行相同校验。
   form.onkeydown=e=>{
     if(e.key==='Enter'&&e.target.tagName==='INPUT'&&!e.isComposing){e.preventDefault();saveRules()}
   }
   // Save against the reviewed version to detect concurrent changes.
   function saveRules(){
     const next=showChange()
     if(!next.valid||!next.changed)return
     run('policy',{hours:next.hours,mb:next.mb,version:policy.version},'已保存，新规则仅适用于此后开始的上传。')
   }
   form.append(fields,error,el('p','hint','1 MB = 1,000,000 字节。普通文件和 Agent 附件共用这组规则。'),
     subheading('生效范围'),el('p','','上传开始时确定规则，保存成功后开始计时。修改规则不会提前删除旧文件，也不会延长原有期限。'),
     sample,el('p','hint','到期后不再接受新下载，已开始的下载可以完成。保留文字、交互记录和过期文件信息。'),
     el('div','actions',revert,save))
   page.append(el('div','spread notice',el('span','stamp',icon('rules'),'当前规则'),el('strong','tint',policyText(policy))),form)
   showChange()
 }
 const screens={overview:overviewPage,disk:diskPage,rules:policyPage}
 screens[section]()
}
