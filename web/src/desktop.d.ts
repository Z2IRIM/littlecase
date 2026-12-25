type HostChoice={id:string;label:string}
type SetupResult={
  ok:boolean;reason?:string;error?:string;admin?:boolean;profiles?:HostChoice[];legacy?:boolean
  origin?:string;label?:string;code?:string;fingerprint?:string;fake?:boolean;os?:string;free?:number
  exists?:boolean;ports?:boolean;pending?:boolean;installed?:string;proxy?:boolean;offline?:boolean
  hours?:number;mb?:number;policy?:{hours:number;mb:number};packages?:string[]
}
interface Window {
  littlecase?: {
    setup(request:{op:string;[key:string]:unknown}):Promise<SetupResult>
    management():Promise<boolean>
    onManagementClose(handler:()=>void):()=>void
    onSetupProgress(handler:(step:string)=>void):()=>void
    instance():Promise<string>
    save(id:string,name:string):Promise<'saved'|'cancelled'|'invalid'|'unavailable'|'failed'>
    copy(text:string):Promise<void>
    reminders(enabled?:boolean):Promise<boolean>
    notify(id:string):Promise<void>
    onOpen(callback:(id:string)=>void):()=>void
  }
}
