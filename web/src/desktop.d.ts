type HostChoice={id:string;label:string}
type SetupResult={
  ok:boolean;reason?:string;error?:string;admin?:boolean;profiles?:HostChoice[];legacy?:boolean
  origin?:string;label?:string;code?:string;fingerprint?:string;fake?:boolean;os?:string;free?:number
  exists?:boolean;ports?:boolean;pending?:boolean;installed?:string;proxy?:boolean;offline?:boolean
  hours?:number;mb?:number;policy?:{hours:number;mb:number};packages?:string[]
}
type WindowCommand='room'|'setup'|'pin'|'hide'|'minimize'|'maximize'|'close'|'picking'|'picked'
type PanelHotkeyState={enabled:boolean;error:string|null}
interface Window {
  littlecase?: {
    rates?():Promise<import('./windows/RateMeter').Rates>
    onRatesChanged?(callback:()=>void):()=>void
    release?(op:string):Promise<import('./windows/UpdatePanel').Release>
    onRelease?(callback:(state:import('./windows/UpdatePanel').Release)=>void):()=>void
    panel?(name:WindowCommand):Promise<boolean|undefined>
    panelHotkey?(enabled?:boolean):Promise<PanelHotkeyState>
    copyImage?(bytes:Uint8Array):Promise<boolean>
    onPanelShow?(callback:()=>void):()=>void
    onPanelEdge?(callback:(edge:'top'|'bottom')=>void):()=>void
    onConsole?(callback:(open:boolean)=>void):()=>void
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
