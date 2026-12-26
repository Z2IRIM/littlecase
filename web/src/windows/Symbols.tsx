import {useLayoutEffect} from 'react'
import mark from '../../../ios/App/Assets.xcassets/LittleCaseMark.imageset/LittleCaseMark.svg?raw'

// Share the packaged mark between the Windows setup screens and the paired panel.
export function Symbols(){
  useLayoutEffect(()=>{
    const root=document.getElementById('root')!
    const url=URL.createObjectURL(new Blob([mark],{type:'image/svg+xml'}))
    root.style.setProperty('--lw-mark','url("'+url+'")')
    return ()=>{
      root.style.removeProperty('--lw-mark')
      URL.revokeObjectURL(url)
    }
  },[])
  return <svg aria-hidden="true" width="0" height="0" className="lw-symbols">
    <defs>
      <symbol id="lw-keyboard" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8"/></symbol>
      <symbol id="lw-chat" viewBox="0 0 24 24"><path d="M6.5 19 3 21l.9-5A9 9 0 0 1 2 10.8C2 5.9 6.5 2.6 12 2.6s10 3.3 10 8.2-4.5 8.6-10 8.6a14 14 0 0 1-5.5-.4Z"/><path strokeWidth="2.6" d="M7.5 11h.01M12 11h.01M16.5 11h.01"/></symbol>
      <symbol id="lw-history" viewBox="0 0 24 24"><path d="M3 10a9.25 9.25 0 1 1 .9 6.5M3 5v5h5M12 7v5l3.4 2"/></symbol>
      <symbol id="lw-gear" viewBox="0 0 24 24"><path d="m10 2-.6 2.2-2.1 1.3-2.3-.6-2 3.5 1.7 1.7v3.5L3 15.4l2 3.5 2.3-.6 2.1 1.3.6 2.3h4l.6-2.3 2.1-1.3 2.3.6 2-3.5-1.7-1.8v-3.5L21 8.4l-2-3.5-2.3.6-2.1-1.3L14 2z"/><circle cx="12" cy="12" r="3.6"/></symbol>
      <symbol id="lw-next" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></symbol>
      <symbol id="lw-prev" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></symbol>
      <symbol id="lw-phone" viewBox="0 0 24 24"><rect x="5.8" y="1.8" width="12.4" height="20.4" rx="2.7"/><path d="M10 4h4M11 19.4h2"/></symbol>
      <symbol id="lw-pc" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4 0v-4"/></symbol>
      <symbol id="lw-mac" viewBox="0 0 24 24"><path d="M4 17V5q0-1 1-1h14q1 0 1 1v12m-18 1h20l-1 1H3Z"/></symbol>
      <symbol id="lw-agent" viewBox="0 0 24 24"><path d="M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6"/></symbol>
      <symbol id="lw-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M4.7 16A2.6 2.6 0 0 1 3 13.6v-8A2.6 2.6 0 0 1 5.6 3h8A2.6 2.6 0 0 1 16 4.7"/></symbol>
      <symbol id="lw-down" viewBox="0 0 24 24"><path d="M12 3v13M6 10l6 6 6-6M4 20h16"/></symbol>
      <symbol id="lw-plus" viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></symbol>
      <symbol id="lw-devices" viewBox="0 0 24 24"><path d="M11 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1M6 21h5m-2 0v-4"/><rect x="14" y="9" width="8" height="13" rx="1.8"/><path d="M17.5 19.5h1"/></symbol>
      <symbol id="lw-pin" viewBox="0 0 24 24"><g transform="rotate(38 12 12)"><path d="M7 3h10l-2 3v5l3 3v1H6v-1l3-3V6zM12 15v7"/></g></symbol>
      <symbol id="lw-original" viewBox="0 0 24 24"><path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M6.5 10l2-1.5V16m7-6 2-1.5V16"/><path strokeWidth="2.2" d="M12 10.7h.01M12 14h.01"/></symbol>
      <symbol id="lw-system" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/></symbol>
      <symbol id="lw-moon" viewBox="0 0 24 24"><path d="M20.9 14A9.1 9.1 0 0 1 10 3.1 9.1 9.1 0 1 0 20.9 14Z"/></symbol>
      <symbol id="lw-type" viewBox="0 0 24 24"><path d="M4.5 20 11 4h2l6.5 16M7.5 14h9"/></symbol>
      <symbol id="lw-grid" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/></symbol>
      <symbol id="lw-clip" viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="5" rx="1.5"/><path d="M8 4.5H6a2 2 0 0 0-2 2V20a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2h-2M8 12h8M8 16h5"/></symbol>
      <symbol id="lw-minus" viewBox="0 0 24 24"><path d="M4 12h16"/></symbol>
      <symbol id="lw-x" viewBox="0 0 24 24"><path d="m5 5 14 14M5 19 19 5"/></symbol>
      <symbol id="lw-arrow" viewBox="0 0 24 24"><path strokeWidth="2.5" d="M12 20V4m-7 7 7-7 7 7"/></symbol>
      <symbol id="lw-wave" viewBox="0 0 24 24"><path d="M2 13h4l3-8 5 14 3-9 2 3h3"/></symbol>
      <symbol id="lw-find" viewBox="0 0 24 24"><circle cx="10.4" cy="10.4" r="7.3"/><path d="m16 16 5 5"/></symbol>
      <symbol id="lw-filter" viewBox="0 0 24 24"><path d="M3 6h18M6 12h12M10 18h4"/></symbol>
      <symbol id="lw-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/></symbol>
      <symbol id="lw-stop" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3"/></symbol>
      <symbol id="lw-ok" viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></symbol>
      <symbol id="lw-fit" viewBox="0 0 24 24"><path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"/><rect x="7" y="8" width="10" height="8" rx="1"/></symbol>
      <symbol id="lw-doc" viewBox="0 0 24 24"><path d="M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h4"/></symbol>
      <symbol id="lw-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4"/></symbol>
      <symbol id="lw-bell" viewBox="0 0 24 24"><path d="M3 17q2-2 2-6a7 7 0 0 1 14 0q0 4 2 6zM10 20q2 3 4 0M12 4V2"/></symbol>
      <symbol id="lw-qr" viewBox="0 0 24 24"><path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h2v2h-2zm6 0v4h-2v3m-4-1v1m7 0v-.1"/></symbol>
      <symbol id="lw-folder" viewBox="0 0 24 24"><path fill="#6db8ff" stroke="none" d="M1 6q0-2.8 3-2.8h4l3 2h9q3 0 3 3v9H1Z"/><rect fill="#1284fa" stroke="none" x="1" y="7.5" width="22" height="13.5" rx="2.6"/></symbol>
      <symbol id="lw-photo" viewBox="0 0 24 24"><rect x="1" y="3" width="18" height="14" rx="3" fill="#68d6d4" stroke="none"/><rect x="5" y="7" width="18" height="14" rx="3" fill="#05b1b8" stroke="white" strokeWidth=".8"/><path d="m7 19 4-4 2 2 4-5 4 5v2Z" fill="white" stroke="none"/><circle cx="11" cy="11.5" r="1.6" fill="white" stroke="none"/></symbol>
      <symbol id="lw-retry" viewBox="0 0 24 24"><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/></symbol>
      <symbol id="lw-max" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="1"/></symbol>
      <symbol id="lw-remove" viewBox="0 0 24 24"><path d="m9 15 6-6M7 12l-3 3a4 4 0 0 0 5.7 5.6l3-3M17 12l3-3a4 4 0 0 0-5.7-5.6l-3 3M3 3l4 4m10 10 4 4"/></symbol>
    </defs>
  </svg>
}
