interface Window {
  littlecase?: {
    instance():Promise<string>
    save(id:string,name:string):Promise<'saved'|'cancelled'|'invalid'|'unavailable'|'failed'>
    copy(text:string):Promise<void>
    reminders(enabled?:boolean):Promise<boolean>
    notify(id:string):Promise<void>
    onOpen(callback:(id:string)=>void):()=>void
  }
}
