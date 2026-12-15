"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bell, ChevronDown, Command, Layers3, Menu, Search, X, type LucideIcon } from "lucide-react";
import { ThemeSwitch } from "./WorkspaceTheme";

type NavItem = readonly [string, LucideIcon];
export function Sidebar({items,page,go,open,close,badges}: {
  items: readonly NavItem[]; page:string; go:(page:string)=>void; open:boolean; close:()=>void; badges:Record<string,number>;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event:KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close]);
  return <>
    {open && <button className="ds-scrim" aria-label="Close navigation" onClick={close}/>}
    <aside className={"ds-rail"+(open?" ds-open":"")}>
      <button className="ds-rail-logo" title="Workspace overview" aria-label="Workspace overview" onClick={()=>go(items[0][0])}><Layers3 size={24}/></button>
      <nav aria-label="Workspace navigation">{items.map(([name,Icon])=><button key={name} title={name} aria-label={name} aria-current={name===page?"page":undefined}
        onClick={()=>go(name)}><Icon size={19}/>{badges[name]>0 && <i/>}</button>)}</nav>
    </aside>
  </>;
}

export type SearchItem = {label:string; detail:string; select:()=>void};
export function Header({brand,section,user,role,notifications,openNav,goInbox,searchItems,children}: {
  brand:string;section:string;user:string;role:string;notifications:number;openNav:()=>void;goInbox:()=>void;
  searchItems:SearchItem[];children:ReactNode;
}) {
  const [query,setQuery]=useState(""), [searchOpen,setSearchOpen]=useState(false), [menu,setMenu]=useState(false);
  const input=useRef<HTMLInputElement>(null), header=useRef<HTMLElement>(null);
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();input.current?.focus();setSearchOpen(true);setMenu(false);}
      if(e.key==="Escape"){setMenu(false);setSearchOpen(false);input.current?.blur();}
    }
    function outside(e:PointerEvent){if(!header.current?.contains(e.target as Node)){setMenu(false);setSearchOpen(false);}}
    window.addEventListener("keydown",key);document.addEventListener("pointerdown",outside);
    return ()=>{window.removeEventListener("keydown",key);document.removeEventListener("pointerdown",outside);};
  },[]);
  const matches=searchItems.filter(i=>(i.label+" "+i.detail).toLowerCase().includes(query.trim().toLowerCase())).slice(0,6);
  function pick(i:SearchItem){setSearchOpen(false);setQuery("");i.select();input.current?.blur();}
  return <header className="ds-header" ref={header}>
    <div className="ds-breadcrumb"><button className="ds-mobile-toggle" aria-label="Open navigation" onClick={openNav}><Menu size={19}/></button>
      <span className="ds-brand">{brand}</span><span aria-hidden="true">/</span><b>{section}</b>
    </div>
    <div className="ds-header-tools">
      <div className="ds-search"><Search size={15}/><input ref={input} aria-label="Search workspace" placeholder="Search workspace" value={query} onFocus={()=>{setSearchOpen(true);setMenu(false);}} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter" && matches[0])pick(matches[0]);}}/><kbd><Command size={10}/> K</kbd>
        {searchOpen && <div className="ds-pop ds-search-results"><div className="ds-pop-heading">Search workspace<button aria-label="Close search" onClick={()=>setSearchOpen(false)}><X size={14}/></button></div>
          {matches.map((item,i)=><button key={i} onClick={()=>pick(item)}><span>{item.label}</span><small>{item.detail}</small></button>)}{!matches.length && <p>No results found.</p>}</div>}
      </div>
      <ThemeSwitch/>
      <button className="ds-bell" title="Open inbox" aria-label={`Open inbox, ${notifications} pending items`} onClick={()=>{setMenu(false);setSearchOpen(false);goInbox();}}><Bell size={18}/>{notifications>0 && <i/>}</button>
      <div className="ds-account"><button className="ds-account-button" aria-label="Account menu" aria-expanded={menu} onClick={()=>{setMenu(!menu);setSearchOpen(false);}}><span className="ds-avatar">{user.slice(0,1).toUpperCase()}</span><span>{user}{role.toLowerCase() !== user.toLowerCase() && <small>{role}</small>}</span><ChevronDown size={13}/></button>
        {menu && <div className="ds-pop ds-account-menu" onClick={()=>setMenu(false)}>{children}</div>}</div>
    </div>
  </header>;
}
