// Use the product mark from the confirmed inbox design.
export function Brand() {
  return <div className="lc-brand">
    <svg viewBox="0 0 36 36" width="33" height="33" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="var(--logo)"/>
      <path d="M9 10.3 21.2 7a2 2 0 0 1 2.4 1.4L26 18 10 21Z" fill="var(--logo-paper)" opacity=".5"/>
      <rect x="9" y="11" width="18" height="14" rx="2.5" fill="var(--logo-paper)" opacity=".83"/>
      <path d="M6.6 17.5h6.6l2.3 3.6h5l2.3-3.6h6.6v7.3a3 3 0 0 1-3 3H9.6a3 3 0 0 1-3-3Z" fill="var(--logo-paper)" stroke="var(--logo)" strokeWidth="1.5"/>
    </svg>LittleCase
  </div>
}

const shapes = {
  arrow:'M4 12h16m-7-7 7 7-7 7',
  server:'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h1m-1 11h1',
  key:'M14 10a5 5 0 1 1 0 4L5 23H2v-4l2-2h3v-3h3zM18 8h.1',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  plus:'M12 4v16M4 12h16',
  check:'m4 12 5 5L20 6',
  bell:'M5 16v-6a7 7 0 0 1 14 0v6l2 2H3zM10 21h4',
  gear:'M12 3v2m0 14v2m-9-9h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-4 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  settings:'M3 7h6m5 0h7M3 17h11m5 0h2M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M19 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  upload:'M3 14v6h18v-6m-9 2V3m-5 5 5-5 5 5',
  write:'M3 7V5h12v2M9 5v14m-3 0h6m3-9h6m-3 0v9m-3 0h6',
  filter:'M3 6h18M6 12h12M9 18h6',close:'M5 5l14 14M5 19 19 5',back:'M15 5l-7 7 7 7',
  file:'M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h4',
  text:'M8 5H4v16h16V5h-4M8 3h8v4H8zM8 11h8M8 15h5',
  message:'M3 10v4h4l13 6V4L7 10zm4 0v4l2 6h3l-2-5',
  question:'M20 12a9 9 0 1 0-16 5l-1 5 5-2a9 9 0 0 0 12-8M9 9a3 3 0 1 1 4 3l-1 2m0 3h.1',
  report:'M14 3H4v18h9M14 3v6h6l-6-6M9 15l4 4 8-8',
  chart:'M3 3v18h18M7 16v-6m5 6V5m5 11v-4',
  form:'M3 3h18v18H3zM3 9h18M10 9v12',
  agent:'M5 7h14v13H5zM12 7V3h-2M2 11v5m20-5v5M9 12v3m6-3v3',
  archive:'M5 2h9l5 5v15H5zM10 2v2m0 3v1m0 3v1m-1 3h3v3H9z',
  send:'M3 10 21 3l-6 18-4-8-8-3zm8 3L21 3',
  inbox:'M3 14l4-10h10l4 10v6H3zm0 0h6l1 2h4l1-2h6',
  devices:'M2 4h14v4M2 4v13h9m-5 3h5m3-9h8v10h-8z'
}

// Draw inbox-specific symbols alongside visible text labels.
export function mark(name:string) {
  const d=Object.hasOwn(shapes,name) ? shapes[name as keyof typeof shapes] : shapes.message
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>
}
