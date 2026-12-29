import { Fragment, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { useIsGuest } from '../lib/viewer';
import { TRAIL_OPEN } from '../lib/explore';
import { PLAN_CHANGED, today } from '../lib/prep';
import { IconSettings } from './icons';

const NAV=[
  {idx:'01',label:'Topics',to:'/',end:true},
  {idx:'02',label:'Explore',to:'/explore'},
  {idx:'03',label:'Timeline',to:'/timeline'},
  {idx:'04',label:'Prep',to:'/prep'},
  {idx:'05',label:'Haseeb bot',to:'/haseeb'},
  {idx:'06',label:'Tarun bot',to:'/tarun'},
];
/** Under Prep, while it is open. */
const PREP_PAGES=[
  {label:'Write',to:'/prep'},
  {label:'Drafts and planning',to:'/prep/plan'},
];
const UTILITY=[
  {to:'/sources',label:'Sources and imports'},
  {to:'/saved',label:'Saved work'},
];
const pageLabel=(path:string)=>{
  if(path==='/'||path.startsWith('/topics/'))return 'Topics';
  return [...NAV,...UTILITY,{to:'/control-center',label:'Control center'}].find((item)=>item.to!=='/'&&path.startsWith(item.to))?.label;
};

type TelegramSync = {
  received: number;
  synced: number;
  ready: number;
  processing: number;
  failed: number;
  updated_at: string | null;
  configured: boolean;
};

type SidebarResponse = {
  telegram_sync: TelegramSync;
  evidence_processing: { ready: number; processing: number; failed: number };
};

export function Shell({children}:{children:React.ReactNode}){
  const location=useLocation();
  const guest=useIsGuest();
  // A guest sees Topics and the Timeline only, and none of the processing status.
  const nav=guest?NAV.filter((item)=>item.to==='/'||item.to==='/timeline').map((item,index)=>({...item,idx:`0${index+1}`})):NAV;
  const counts=useQuery<SidebarResponse>(guest?null:'/sidebar');
  const inPrep=!guest&&location.pathname.startsWith('/prep');
  // How much is still to go out from today on.
  const open=useQuery<{open:number}>(inPrep?`/prep/plan/open?from=${today()}`:null,[location.pathname]);
  useEffect(()=>{window.addEventListener(PLAN_CHANGED,open.refetch);return()=>window.removeEventListener(PLAN_CHANGED,open.refetch)},[open.refetch]);
  // The trail that is open stands under Explore by its name.
  const inExplore=!guest&&location.pathname.startsWith('/explore');
  const [trail,setTrail]=useState<{id:string;name:string}|null>(null);
  useEffect(()=>{const follow=(event:Event)=>setTrail((event as CustomEvent).detail);window.addEventListener(TRAIL_OPEN,follow);return()=>window.removeEventListener(TRAIL_OPEN,follow)},[]);
  const pages=(to:string):Array<{label:string;to:string;end:boolean;count?:number}>=>to==='/prep'&&inPrep?PREP_PAGES.map((page)=>({...page,end:true,count:page.to==='/prep/plan'?open.data?.open:undefined})):to==='/explore'&&inExplore&&trail?[{label:trail.name,to:`/explore/${trail.id}`,end:false},{label:'All trails',to:'/explore',end:true}]:[];
  const [theme,setTheme]=useState<'light'|'dark'>(()=>document.documentElement.dataset.theme==='dark'?'dark':'light');
  const [menuOpen,setMenuOpen]=useState(false);
  useEffect(()=>{window.scrollTo({top:0});setMenuOpen(false)},[location.pathname]);
  useEffect(()=>{
    if(!menuOpen)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setMenuOpen(false)};
    window.addEventListener('keydown',close);
    return()=>window.removeEventListener('keydown',close);
  },[menuOpen]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')counts.refetch()};
    const timer=window.setInterval(refresh,5_000);
    document.addEventListener('visibilitychange',refresh);
    return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh)};
  },[counts.refetch]);
  const leave=()=>{void fetch('/api/auth/logout',{method:'POST'}).finally(()=>window.location.assign('/'))};
  const toggleTheme=()=>{const next=theme==='dark'?'light':'dark';setTheme(next);document.documentElement.dataset.theme=next;document.documentElement.style.colorScheme=next;localStorage.setItem('theme',next)};
  const sync=counts.data?.telegram_sync;
  const evidence=counts.data?.evidence_processing;
  const syncState=counts.error||sync?.configured===false
    ?{label:'Telegram sync unavailable',color:'var(--dim)'}
    :(sync?.failed || evidence?.failed)
      ?{label:'Sources need attention',color:'var(--rose)'}
      :(sync?.processing || evidence?.processing)
        ?{label:'Source processing active',color:'var(--brass)'}
        :sync
          ?{label:'Sources processed',color:'var(--cyan)'}
          :{label:'Reading live sync',color:'var(--dim)'};
  const current=pageLabel(location.pathname);
  return <div className="grid min-h-screen grid-cols-1 bg-background font-sans text-foreground md:grid-cols-[206px_1fr]">
    <aside className="sticky top-0 z-30 flex flex-col border-b border-[var(--line)] bg-background md:h-screen md:border-r md:border-b-0 md:py-[22px]">
      {/* On phones the sidebar collapses into a top bar with a menu. */}
      <div className="flex min-h-14 items-center justify-between gap-3 px-4 md:block md:min-h-0 md:px-5 md:pb-[26px]">
        <div className="min-w-0"><div className="text-sm font-bold tracking-tight">Intel Desk{current?<span className="font-normal text-dim md:hidden"> / {current}</span>:null}</div><div className="mt-[5px] hidden font-mono text-[11px] tracking-[0.09em] uppercase text-dim md:block">{guest?'Guest · read only':'Private · single seat'}</div></div>
        <button type="button" aria-expanded={menuOpen} aria-controls="site-menu" onClick={()=>setMenuOpen((open)=>!open)} className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--line-strong)] px-3 text-[13px] font-medium md:hidden">
          <span>{menuOpen?'Close':'Menu'}</span>
          <span aria-hidden="true" className="font-mono text-[15px] leading-none">{menuOpen?'×':'≡'}</span>
        </button>
      </div>
      <div id="site-menu" className={`${menuOpen?'flex':'hidden'} max-h-[calc(100dvh-3.5rem)] flex-col overflow-y-auto border-t border-[var(--line)] pt-2 pb-4 md:flex md:max-h-none md:flex-1 md:overflow-visible md:border-t-0 md:p-0`}>
      <nav aria-label="Surfaces" className="flex flex-col gap-px px-2.5">{nav.map((item)=><Fragment key={item.to}><NavLink to={item.to} end={item.end} className={({isActive})=>`flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-[9px] text-[14px] font-medium transition-all duration-200 md:min-h-0 md:items-baseline md:text-[13.5px] ${isActive?'bg-[var(--panel-2)] text-foreground shadow-[var(--shadow-card)]':'text-muted-foreground hover:bg-[var(--panel)] hover:text-foreground'}`}>{({isActive})=><><span className={`font-mono text-[11px] ${isActive?'text-[var(--accent-text)]':'text-dim'}`}>{item.idx}</span>{item.label}</>}</NavLink>
        {pages(item.to).map((page)=><NavLink key={page.to} to={page.to} end={page.end} className={({isActive})=>`ml-[27px] flex min-h-10 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[13px] leading-snug md:min-h-0 md:text-[12.5px] ${isActive?'font-medium text-foreground':'text-muted-foreground hover:text-foreground'}`}>{page.label}{page.count?<span className="font-mono text-[10.5px] text-dim" aria-label={`${page.count} to go`}>{page.count}</span>:null}</NavLink>)}</Fragment>)}</nav>
      <div className="mt-4 px-2.5 md:mt-auto md:pt-5">
        {guest?(
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-3 shadow-[var(--shadow-card)]" data-testid="guest-note">
            <p className="font-mono text-[11px] font-medium text-muted-foreground">Mark Gerhart's crypto research</p>
            <p className="mt-2 border-t border-[var(--line)] pt-2 text-[12.5px] leading-relaxed text-muted-foreground">Topics and analysis are written by AI from podcasts and articles and can contain mistakes. Check the original before relying on them. Nothing here is investment advice.</p>
            <button type="button" className="mt-2 cursor-pointer font-mono text-[11px] text-[var(--accent-text)] underline underline-offset-2" onClick={leave}>Leave guest view</button>
          </div>
        ):<>
        <div className="mb-2 flex flex-col gap-px">{UTILITY.map(item => <NavLink key={item.to} to={item.to} className={({isActive})=>`flex min-h-11 items-center rounded-lg px-2.5 py-2 text-[13px] md:min-h-0 md:text-[12.5px] ${isActive?'bg-[var(--panel-2)] text-foreground':'text-muted-foreground hover:bg-[var(--panel)]'}`}>{item.label}</NavLink>)}</div>
        <div className="border-t border-[var(--line)] pt-3">
          <NavLink aria-label="Control center" to="/control-center" className={({isActive})=>`flex min-h-11 items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium no-underline transition-all duration-200 ${isActive?'bg-[var(--panel-2)] text-foreground shadow-[var(--shadow-card)]':'text-muted-foreground hover:bg-[var(--panel)] hover:text-foreground'}`}>
            {({isActive})=><><span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${isActive?'border-[var(--brass)] text-[var(--accent-text)]':'border-[var(--line)] text-dim'}`}><IconSettings/></span><span className="min-w-0"><span className="block leading-tight">Control center</span><span className="mt-1 block whitespace-nowrap font-mono text-[11px] font-normal uppercase tracking-[0.04em] text-dim">Page instructions</span></span></>}
          </NavLink>
        </div>
        <div aria-live="polite" className="mt-2.5 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-3 shadow-[var(--shadow-card)] " data-testid="telegram-sync-status">
          <div className="flex items-center gap-2 font-mono text-[11px]"><span className="inline-block h-[6px] w-[6px] shrink-0 rounded-full" style={{backgroundColor:syncState.color}}/><strong className="font-medium text-muted-foreground">{syncState.label}</strong></div>
          {sync?<dl className="mt-2.5 grid grid-cols-4 md:grid-cols-2 gap-x-3 gap-y-2 border-t border-[var(--line)] pt-2.5 font-mono"><div><dd className="text-[13px] font-medium tabular-nums text-foreground">{sync.received}</dd><dt className="mt-0.5 text-[10px] md:text-[11px] uppercase tracking-[0.05em] text-dim">received</dt></div><div><dd className="text-[13px] font-medium tabular-nums text-foreground">{evidence?.ready ?? 0}</dd><dt className="mt-0.5 text-[10px] md:text-[11px] uppercase tracking-[0.05em] text-dim">processed</dt></div><div><dd className="text-[13px] font-medium tabular-nums text-foreground">{sync.processing + (evidence?.processing ?? 0)}</dd><dt className="mt-0.5 text-[10px] md:text-[11px] uppercase tracking-[0.05em] text-dim">processing</dt></div><div><dd className="text-[13px] font-medium tabular-nums text-foreground">{sync.failed + (evidence?.failed ?? 0)}</dd><dt className="mt-0.5 text-[10px] md:text-[11px] uppercase tracking-[0.05em] text-dim">failed</dt></div></dl>:<div className="mt-2.5 border-t border-[var(--line)] pt-2.5 font-mono text-[11px] leading-relaxed text-dim">Waiting for current status</div>}
        </div>
        </>}
        <button aria-label="Dark mode" aria-pressed={theme==='dark'} className="mt-1.5 flex min-h-11 w-full items-center justify-between rounded-lg border-0 bg-transparent px-2.5 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-[var(--panel)] hover:text-foreground" type="button" onClick={toggleTheme}><span>Dark mode</span><span aria-hidden="true" className={`flex h-5 w-9 items-center rounded-full border p-[2px] ${theme==='dark'?'justify-end border-[var(--brass)] bg-[color-mix(in_srgb,var(--brass)_18%,transparent)]':'justify-start border-[var(--line-strong)] bg-[var(--panel-2)]'}`}><span className={`block h-[14px] w-[14px] rounded-full ${theme==='dark'?'bg-[var(--brass)]':'bg-[var(--dim)]'}`}/></span></button>
      </div>
      </div>
    </aside>
    <main id="main" className={`min-w-0 ${/^\/explore\/./.test(location.pathname)?'max-w-[1340px]':'max-w-[1140px]'} px-5 pt-6 pb-20 md:px-10 md:pt-[34px] md:pb-[90px]`}><div className="desk-rise">{children}</div></main>
  </div>;
}
