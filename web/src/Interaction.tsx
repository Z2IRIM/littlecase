import { useState,type FormEvent } from 'react'
import { api,type Item,type Values,type Field } from './api'
import { mark } from './marks'
import { Icon,label as actionLabel } from './windows/RoomActions'

// Build a draft only from the declared controls; optional empty single-selects stay absent.
function initial(fields:Field[]) {
  return Object.fromEntries(fields.flatMap(f=>f.initial===undefined?[]:[[f.id,f.initial]])) as Values
}

export type Draft={values:Values;op:string}
export type Drafts=Map<string,Draft>

// User edits stay local even when switching between items. Only explicit submission writes a result.
export function Interaction({item,drafts,reload}:{item:Item;drafts:Drafts;reload:()=>void}) {
  const fields=item.fields!
  const [draft,set]=useState<Draft>(()=>drafts.get(item.id)??{values:initial(fields),op:crypto.randomUUID()})
  const [error,fail]=useState('')
  const [busy,sending]=useState(false)
  const [submitted,saved]=useState<Values>()
  const question=item.type==='question'
  const result=item.result??submitted
  function update(id:string,value:string|string[]) {
    const next={values:{...draft.values,[id]:value},op:crypto.randomUUID()}
    drafts.set(item.id,next)
    set(next)
    fail('')
  }
  async function answer(event:FormEvent) {
    event.preventDefault()
    sending(true)
    fail('')
    try {
      await api('requests/'+item.id+'/responses',draft)
      drafts.delete(item.id)
      saved(draft.values)
    } catch(e){fail((e as Error).message)}
    finally {sending(false);reload()}
  }
  if(item.status==='cancelled')return <div className="lc-note">请求已撤销</div>
  if(result)return <div className="lc-note">
    <h3>{item.status==='received'?'已送达':question?'已回复，待送达':'已提交，待送达'}</h3>
    {fields.map(f=><div key={f.id}>{f.label}　{Array.isArray(result[f.id])?(result[f.id] as string[]).join('、'):result[f.id]||'—'}</div>)}
  </div>
  return <form className="lc-config request" onSubmit={answer}>
    {fields.map(field=>{
      const {id,label,required,options,type}=field
      const value=draft.values[id]
      const name=label+(required?' *':'')
      if(type==='text')return <label key={id}>{name}
        {question?<textarea value={value??''} required={required} disabled={busy} maxLength={10000} rows={3} onChange={e=>update(id,e.target.value)}/>:
          <input type="text" value={value??''} required={required} disabled={busy} maxLength={10000} onChange={e=>update(id,e.target.value)}/>}
      </label>
      if(type==='single')return <fieldset key={id} disabled={busy}>
        <legend>{name}</legend><div className="lc-options">
          {options?.map(o=><button key={o} type="button" className="lc-option" aria-pressed={value===o}
            onClick={()=>update(id,o)}>{o}</button>)}
        </div>
      </fieldset>
      const set=Array.isArray(value)?value:[]
      return <fieldset key={id} disabled={busy}><legend>{name}</legend>
        <div className="lc-sections">{options?.map(o=><label key={o}>
          <input type="checkbox" checked={set.includes(o)} onChange={e=>update(id,e.target.checked?[...set,o]:set.filter(s=>s!==o))}/>{o}
        </label>)}</div>
      </fieldset>
    })}
    {error && <div className="lc-error" role="alert">{error}</div>}
    <div className="lc-actions">
      <span className="lc-small">发回 {item.source}{item.task?' · '+item.task:''}</span>
      <button className="lc-blue" disabled={busy} {...actionLabel(question?'发送回答':'提交配置')}>
        {window.littlecase?.panel?<Icon name="arrow"/>:<>{mark('send')}{question?'发送回答':'提交配置'}</>}</button>
    </div>
  </form>
}
