 const root=document.getElementById('lc-private-console')
 const ui=id=>root.querySelector('[data-ui="'+id+'"]')
 const action=id=>root.querySelector('[data-do="'+id+'"]')
 const symbols={
  pc:'M3 4h18v12H3zM12 16v4M7 20h10',
  phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM10 18h4',
  browser:'M3 4h18v16H3ZM3 9h18M6 6.5h.1m3 0h.1',
  key:'M4 8a5 5 0 1 0 8 4l8-8m-4 4 3 3m-1-5 3 3M7 12h.1',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  check:'m4 12 5 5L20 6',
  clock:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 6v6l4 2',
  revoke:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m3-6 12 12',
  copy:'M9 9h12v12H9ZM5 16H3V3h13v2',
  plus:'M5 12h14M12 5v14',
  tool:'m8 7-5 5 5 5m8-10 5 5-5 5M14 4l-4 16',
  arrow:'m9 6 6 6-6 6',
  shield:'m12 2 8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-5',
  pulse:'M2 12h5l3-8 4 16 3-8h5',
  devices:'M2 4h15v4M2 4v13h9m-5 3h5m3-9h8v10h-8z',
  drive:'M3 14l3-10h12l3 10v6H3zM3 14h18m-14 3h.1m3 0h.1',
  storage:'M4 6a8 3 0 0 0 16 0 8 3 0 0 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  rules:'M3 7h6m5 0h7M3 17h11m5 0h2M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M19 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  backup:'M3 11a9 9 0 1 1 2.5 7.3M3 5v6h6m3-4v6l3 2',
  box:'M3 4h18v5H3ZM5 9v11h14V9m-10 4h6',
  log:'M5 3h14v18H5zM9 8h6M9 12h6m-6 4h4',
  refresh:'M3 10a9 9 0 0 1 15-5l3 3m0-5v5h-5m5 6a9 9 0 0 1-15 5l-3-3m0 5v-5h5',
  warn:'M12 3 2 21h20zM12 10v4m0 3v.1',
  server:'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h.15M7 17.5h.15M15 6.5h2m-2 11h2',
  file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
  clean:'m14 4 6 6-9 10H7L2 15zM10 8l6 6M10 20h11',
  stop:'M12 2v9M6 5a9 9 0 1 0 12 0'
 }
 const sections={overview:['服务状态','pulse'],access:['设备授权','devices'],disk:['存储管理','drive'],rules:['文件保留规则','rules'],backups:['备份与恢复','backup'],history:['操作记录','log']}
 const minute=60000,unitHour=60*minute
 const timeOf=t=>date(t,true).slice(-5)
 const sum=(items,field='size')=>items.reduce((s,e)=>s+e[field],0)
 const policyText=policy=>policy.hours+' 小时 · '+policy.mb+' MB'
 // 保留小文件的实际量级。
 function format(amount){
   if(amount>=1000)return Number((amount/1000).toFixed(2))+' GB'
   if(amount>=1)return Number(amount.toFixed(2))+' MB'
   if(amount>=.001)return Number((amount*1000).toFixed(1))+' KB'
   return Math.round(amount*1e6)+' B'
 }
 // 服务器内容仅作为文本插入。
 function el(tag,css,...children){
   const node=document.createElement(tag)
   if(css)node.className=css
   node.append(...children)
   return node
 }
 // 同一组线性图标区分配对来源和授权通道。
 function icon(key,size=17){
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
   const p=document.createElementNS(svg.namespaceURI,'path')
   for(const [k,v] of Object.entries({viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true}))svg.setAttribute(k,v)
   p.setAttribute('d',symbols[key])
   svg.append(p)
   return svg
 }
 // 操作按钮保持键盘可用。
 function button(label,css,click,mark){
   const b=el('button',css+' cursor-interaction',label)
   b.type='button'
   if(mark)b.prepend(icon(mark))
   b.onclick=click
   return b
 }
 // 统一管理列表的日期与时间精度。
 function date(t,withTime=false){
   const d=new Date(t)
   const fmt=n=>String(n).padStart(2,'0')
   return d.getFullYear()+'/'+fmt(d.getMonth()+1)+'/'+fmt(d.getDate())+(withTime?' '+fmt(d.getHours())+':'+fmt(d.getMinutes()):'')
 }
 // 操作反馈不覆盖后台的授权数据。
 function notice(message='',bad=false){
   ui('status').hidden=!message
   ui('status').classList.toggle('bad',bad)
   ui('status').textContent=message
 }
 // 组织模块标题和本地操作。
 function heading(...controls){
   ui('page').append(el('div','heading',el('h2','',sections[ui('page').dataset.section][0]),el('div','inline',...controls)))
 }
 // 提供段落内的快捷入口。
 function subheading(label,...tools){
   return el('div','spread section-title',el('h3','',label),...tools)
 }
 // 将快照和记录元数据整理成只读字段。
 function facts(rows){
   const list=el('dl','detail-list')
   rows.forEach(([label,value])=>list.append(el('div','spread',el('dt','',label),el('dd','',value))))
   return list
 }

export { root,ui,action,sections,minute,unitHour,timeOf,sum,policyText,format,el,icon,button,date,notice,heading,subheading,facts }
