import {ui,el,icon,button,date,notice,heading,subheading,facts,minute,unitHour,format,timeOf,sum,policyText,sections} from './common.js'

let draft=null,openBackup=''

// Render management pages from the latest checked state.
export function showPage({model,run,visit,now,confirmTask,render,section,compactEvent}) {
 const {codes}=model
 const active=()=>model.people.filter(p=>!p.state)
 const available=()=>model.free
 const validFiles=(files=model.files)=>files.filter(f=>f.until>now())
 const dueFiles=()=>model.files.filter(f=>f.until<=now())
 const sizeOfData=()=>sum(model.files)+model.db
 const sizeOfSnapshot=()=>sum(validFiles())+model.db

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
   if(available()<sizeOfSnapshot())return {text:'存储空间不足',note:'可用空间不足以创建完整备份。',cls:'attention',icon:'warn'}
   if(model.snapshots.some(b=>b.status==='校验失败'))return {text:'有备份未通过校验',note:'当前收件箱正常，问题备份不能用于恢复。',cls:'attention',icon:'warn'}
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
   const fix=good&&result.cls==='attention'?button('查看问题','quiet',()=>visit(available()<sizeOfSnapshot()||model.fault?'disk':'backups'),'arrow'):button(good?'重启服务':'启动服务',good?'quiet':'primary',restartApp,good?'refresh':'stop')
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
     const canUpdate=['0.2.0','0.3.0','0.4.0','0.5.0','0.6.0','0.7.0'].includes(model.version)&&model.version!==model.availableVersion
     const update=button('备份并更新','primary',()=>confirmTask('备份并更新服务端？',
       '短暂停止收发，创建并校验备份。启动检查失败时自动回退到此前版本。','开始更新',
       ()=>run('upgrade',{},'已更新服务端并完成校验。'),
       {rows:[['当前版本',model.version],['目标版本',model.availableVersion],['已有授权','保留']]}))
     update.disabled=!good||!model.https||!model.integrity
     const label=canUpdate?'可更新至 '+model.availableVersion:model.version===model.availableVersion?'与客户端内置版本一致':'请核对客户端与服务端版本'
     page.append(el('div','spread spec',el('span','copy',el('strong','','服务端 '+(model.version||'版本未知')),el('span','hint',label)),
       canUpdate?update:el('span','hint',model.web?'网页客户端已启用':'仅开放 API')))
   }
   page.append(subheading('磁盘使用',button('管理存储','link',()=>visit('disk'))))
   showDisk(page,true)
   const last=model.snapshots[0]
   page.append(el('div','overview-links',
     shortcut('access','已授权设备',active().length+' 台 · '+codes.length+' 个待用码'),
     shortcut('rules','文件规则',policyText(model.policy)),
     shortcut('backups','最近备份',last?date(last.at,true).slice(5):'尚未备份')))
   page.append(subheading('最近操作',button('全部记录','link',()=>visit('history'))))
   if(!model.events.length)page.append(el('p','hint','暂无操作记录'))
   model.events.slice(0,2).forEach(event=>page.append(compactEvent(event)))
 }
 // 使用统一的容量口径，磁盘分段与图例来自同一组数据。
 function showDisk(page,compact=false){
   const free=available()
   const staged=sum(model.extra)+(model.stage?.size||0)
   const parts=[
     ['有效原件',sum(validFiles()),'a'],['数据库',model.db,'b'],['待清理',sum(dueFiles()),'d'],
     ['本机备份',sum(model.snapshots),'c'],['恢复副本与旧实例',staged,'g'],['其他占用',model.other,'e'],['可用',free,'f']
   ]
   const condensed=[['当前实例',sizeOfData(),'a'],['备份与副本',sum(model.snapshots)+staged,'c'],['其他占用',model.other,'e'],['可用',free,'f']]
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
   page.append(el('div','spread',el('div','disk-label',el('span','metric',format(model.capacity-free)),el('span','hint','已用 / '+format(model.capacity))),el('span',free<sizeOfSnapshot()?'negative':'hint','可用 '+format(free))),track,legend)
 }

 // Expiry never removes item history or independent snapshots.
 function cleanupJob(){
   const due=dueFiles()
   const description=(model.running?'会短暂停止收件箱服务。':'')+'仅清理已到期原件，保留有效原件、历史条目及独立备份。'
   confirmTask('复核并清理到期原件？',description,'开始复核',()=>run('cleanup',{},'已完成复核与清理。'),
     {rows:[['待清理原件',sum(due,'count')+' 份'],['预计释放',format(sum(due))]]})
 }
 // 分类占用可用于判断需要清理原件还是管理备份。
 function diskPage(){
   const page=ui('page'),files=validFiles(),due=dueFiles()
   heading(button('复核并清理','quiet',cleanupJob,'clean'))
   showDisk(page)
   if(available()<sizeOfSnapshot())page.append(el('div','notice warn','空间不足。新备份预计需要 '+format(sizeOfSnapshot())+'，当前还差 '+format(sizeOfSnapshot()-available())+'。',button('查看备份','link',()=>visit('backups'))))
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
   page.append(subheading('独立副本',button('备份与恢复','link',()=>visit('backups'))),
     spec('box','本机备份',model.snapshots.length+' 份 · '+format(sum(model.snapshots))))
   if(model.stage)page.append(spec('backup','待切换副本',format(model.stage.size)))
   if(model.extra.length)page.append(spec('storage','切换前保留的实例',model.extra.length+' 份 · '+format(sum(model.extra))))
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
 // 快照和恢复都在独立位置完成，不能直接覆盖当前实例。
 function createBackup(){
   confirmTask('创建本机备份？',(model.running?'会短暂停止服务，完成后自动启动。':'')+'备份不保存设备凭据、配对码和推送令牌。',
     '开始备份',()=>run('backup',{},'备份已创建并通过校验。'),{rows:[['预计占用',format(sizeOfSnapshot())],['目标','本机独立备份目录'],['有效原件',sum(validFiles(),'count')+' 份']]})
 }
 // Recompute the database and file hashes on demand.
 function verifyBackup(b){
   confirmTask('校验这份备份？','核对数据库完整性与快照中的原件。此操作不会中断服务。','开始校验',
     ()=>run('verify',{id:b.id},'备份校验通过。'),{rows:[['生成时间',date(b.at,true)],['备份占用',format(b.size)]]})
 }
 // Explain the scope and warn on removal of the final healthy snapshot.
 function deleteBackup(b){
   const last=!b.bad&&!model.snapshots.some(x=>x.id!==b.id&&!x.bad)
   confirmTask('删除这份本机备份？',(last?'这是最后一份可用备份。':'')+'删除后无法恢复这份备份。当前实例、其他备份和已生成的恢复副本不受影响。','确认删除',
     ()=>run('delete',{id:b.id},'已删除指定备份。'),{danger:true,rows:[['生成时间',date(b.at,true)],['原件数量',sum(b.files,'count')+' 份'],['占用',format(b.size)]]})
 }
 // Never activate a newly staged copy implicitly.
 function prepareRestore(b){
   const count=sum(validFiles(b.files),'count')
   confirmTask('恢复到独立目录？','先校验快照，再建立独立副本。当前实例继续运行，暂不切换。原件沿用原到期时间，过期原件不会恢复。','创建恢复副本',
     ()=>run('stage',{id:b.id},'副本已就绪，当前实例未切换。'),{rows:[['快照时间',date(b.at,true)],['恢复有效原件',count+' 份'],['跳过过期原件',sum(b.files,'count')-count+' 份'],['副本规则',policyText(b.policy)]]})
 }
 // Explicitly show loss of newer changes, connections and invitations.
 function activateStage(){
   const b=model.stage
   if(b.bad)return notice('副本未通过校验，请放弃后重新恢复。',true)
   confirmTask('切换到恢复副本？',(model.running?'会短暂停止服务。':'')+'当前实例将被单独保留。备份之后的新内容不会出现在恢复副本中。全部设备需重新配对。','确认切换',
     ()=>run('activate',{id:b.id},'已切换恢复副本，请重新配对设备。'),{danger:true,rows:[['备份时间',date(b.at,true)],['有效原件',sum(validFiles(b.files),'count')+' 份'],['切换后的规则',policyText(b.policy)],['需要重新配对',active().length+' 台设备'],['待用配对码',codes.length+' 个']]})
 }
 // Discard only the staged directory.
 function discardStage(){
   confirmTask('放弃这个恢复副本？','现有设备、当前实例和原始备份保持不变。','放弃副本',
     ()=>run('discard',{id:model.stage.id},'已放弃恢复副本。'),{danger:true})
 }
 // 展开一个备份查看恢复范围及校验结果。
 function snapshotRow(b){
   const row=el('div','record')
   const opened=openBackup===b.id
   const toggle=button('','record-row',()=>{
     openBackup=opened?'':b.id
     const next=snapshotRow(b)
     row.replaceWith(next)
     next.querySelector('button').focus({preventScroll:true})
   })
   toggle.dataset.snapshot=b.id
   toggle.setAttribute('aria-expanded',String(opened))
   toggle.append(el('span','iconbox',icon('box',19)),el('span','copy',el('strong','',date(b.at,true)),el('span','hint',format(b.size)+' · '+sum(b.files,'count')+' 份原件')),
     el('span','tag '+(b.bad?'bad':b.status==='已校验'?'':'neutral'),b.status),icon('arrow',16))
   row.append(toggle)
   if(opened){
     const live=sum(validFiles(b.files),'count')
     const restore=button('恢复到新目录','primary',()=>prepareRestore(b),'backup')
     restore.disabled=!!model.stage||b.bad
     const actions=el('div','actions',button('删除备份','danger',()=>deleteBackup(b)),button('校验','quiet',()=>verifyBackup(b),'shield'),restore)
     const body=el('div','record-body',facts([['快照中的规则',b.policy?policyText(b.policy):'无法读取'],['当前可恢复原件',live+' 份'],['已到期，恢复时跳过',sum(b.files,'count')-live+' 份']]))
     if(b.bad)body.append(el('p','negative','内容校验失败，已阻止恢复。请选择其他备份。'))
     if(model.stage)body.append(el('p','hint','请先切换或放弃上方的恢复副本。'))
     body.append(actions)
     row.append(body)
   }
   return row
 }
 // 备份列表与待切换的恢复副本相互独立。
 function backupPage(){
   const page=ui('page')
   heading(button('创建备份','primary',createBackup,'plus'))
   const total=el('div','spread',el('span','stamp',icon('drive'),'本机备份 · '+model.snapshots.length+' 份'),el('strong','',format(sum(model.snapshots))))
   const hint=el('p','hint','独立保存，不随在线原件到期而删除。同机备份不能防止整盘丢失。')
   page.append(total,hint)
   if(model.stage){
     const b=model.stage
     page.append(el('div','staged',el('h3','',b.bad?'恢复副本校验失败':'恢复副本已就绪'),
       el('p','',date(b.at,true)+' 的备份 · '+format(b.size)+' · '+sum(validFiles(b.files),'count')+' 份有效原件'),
       el('p','hint','当前实例仍在使用。切换后所有设备需要重新配对。'),
       el('div','actions',button('放弃副本','quiet',discardStage),button('切换到此副本','primary',activateStage))))
   }
   if(available()<sizeOfSnapshot())page.append(el('div','notice warn','本机剩余 '+format(available())+'，不足以创建 '+format(sizeOfSnapshot())+' 的备份。',button('管理存储','link',()=>visit('disk'))))
   if(model.snapshots.length){
     page.append(subheading('备份列表',el('span','hint','按生成时间排序')))
     model.snapshots.forEach(b=>page.append(snapshotRow(b)))
   }else page.append(el('div','empty',icon('box',27),el('h3','','暂无本机备份'),el('p','hint','创建第一份备份以保存当前实例。')))
   page.append(el('div','notice',el('h4','','恢复范围'),el('p','hint','包含文字、交互记录、文件规则和未过期原件。设备凭据、配对码、推送令牌均不恢复。')))
 }
 const screens={overview:overviewPage,disk:diskPage,rules:policyPage,backups:backupPage}
 screens[section]()
}
