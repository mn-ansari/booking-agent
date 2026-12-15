"use client";
import { useState } from "react";
import { CalendarCheck2, CalendarDays, ChevronRight, Inbox, MessageCircle, PhoneCall, Radio, Settings2 } from "lucide-react";
import { ActivityList, AnalyticsChart, ChannelBreakdown, ReceptionStatus, StatCard, OverviewToolbar } from "./DashboardWidgets";
import { dayIn, localTime, type Obj } from "./lib";
import { useHandoffs } from "./Reception";

const BLUE="#477b9a", SLATE="#7894a5", PALE="#b9cbd6";
const shift = (day: string, days: number) => new Date(Date.parse(day+"T12:00:00Z")+days*86400000).toISOString().slice(0,10);
function range(period:string,today:string) {
  const monday=shift(today,-((new Date(today+"T12:00:00Z").getUTCDay()+6)%7));
  const start=period==="month"?today.slice(0,7)+"-01":shift(monday,period==="last"?-7:0);
  const date=new Date(start+"T12:00:00Z");
  const length=period==="month"?new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate():7;
  const previous=period==="month"?shift(start,-1).slice(0,7)+"-01":shift(start,-7);
  return {days:Array.from({length},(_,i)=>shift(start,i)),start,previous};
}
const channelNames:Record<string,string>={reception:"Reception",chat:"Chat",web:"Booking page",direct:"Booking page",voice:"Voice",whatsapp:"WhatsApp",seed:"Demo"};
const when=(date:string,zone:string)=>new Date(date).toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:zone});

function InboxPreview({ callbacks, failures, branches, zone, open }: {
  callbacks: Obj[]; failures: number; branches: Obj[]; zone: string; open: () => void;
}) {
  const [view, setView] = useState<"Callbacks" | "Live chats">("Callbacks");
  const chats = view === "Live chats";
  const { rows, readError } = useHandoffs(chats);
  const branchName = (branch: string) => branches.find(b => b.id === branch)?.name || branch;
  const entries = chats
    ? (rows || []).filter(r => !r.closed).slice(0, 5).map(r => ({
        id: r.id, title: branchName(r.branch), detail: r.items.at(-1)?.text,
        meta: r.items.at(-1)?.by === "customer" ? "Customer" : "Reception",
      }))
    : callbacks.filter(r => r.status === "open").slice(0, 5).map(r => ({
        id: r.id, title: r.contact, detail: r.summary, meta: when(r.created_at, zone),
      }));
  const Icon = chats ? MessageCircle : PhoneCall;
  return <section className="ds-card overview-inbox" aria-label="Inbox preview">
    <div className="ds-card-head"><h2><Inbox size={18}/>Inbox</h2><button onClick={open}>Open inbox</button></div>
    <div className="inbox-views" role="group" aria-label="Inbox view">
      {(["Callbacks", "Live chats"] as const).map(label =>
        <button key={label} aria-pressed={view === label} onClick={() => setView(label)}>{label}</button>)}
    </div>
    {chats && readError && <p className="ds-empty" role="alert">{readError}</p>}
    {entries.length ? <ul className="inbox-preview-list">{entries.map(entry =>
      <li key={entry.id}><span className="ds-icon-tile"><Icon size={15}/></span>
        <div><strong dir="auto">{entry.title}</strong><p dir="auto">{entry.detail}</p></div>
        <small>{entry.meta}</small></li>)}</ul>
      : !(chats && readError) && <p className="ds-empty">{chats ? rows ? "No open live chats." : "Loading live chats…" : "No open callback requests."}</p>}
    {failures > 0 && <button className="inbox-issues" onClick={open}>{failures} delivery {failures === 1 ? "issue" : "issues"}<ChevronRight size={15}/></button>}
  </section>;
}

export default function DashboardOverview({data,go,edit,book}: {
  data:Obj; go:(page:string)=>void; edit:(record:Obj)=>void; book:()=>void;
}) {
  const [period,setPeriod]=useState("week");
  const cfg=data.draft, zone=cfg.branches[0]?.timezone || "Asia/Karachi", today=dayIn(zone);
  const {days,start,previous}=range(period,today);
  const bookings:Obj[]=data.bookings, callbacks:Obj[]=data.inbox;
  const published=!!data.published_at, priv=["manager","owner"].includes(data.user.role);
  const comparison=period==="month"?"vs last month":"vs prior week";
  const bookingDays=bookings.map(r=>dayIn(zone,new Date(r.starts)));
  const confirmedDays=bookingDays.filter((_,i)=>bookings[i].status==="confirmed");
  const callbackDays=callbacks.map(r=>dayIn(zone,new Date(r.created_at)));
  const series=(dates:string[],label:string,color:string)=>{
    const counts=new Map<string,number>();
    for(const day of dates) counts.set(day,(counts.get(day)||0)+1);
    return {label,color,values:days.map(day=>counts.get(day)||0)};
  };
  const all=series(bookingDays,"Appointments",BLUE), confirmed=series(confirmedDays,"Confirmed",SLATE), calls=series(callbackDays,"Callbacks",PALE);
  const prior=(dates:string[])=>dates.filter(d=>d>=previous && d<start).length;
  const selected=bookings.filter((_,i)=>bookingDays[i]>=start && bookingDays[i]<=days[days.length-1]);
  const channels=new Map<string,number>();
  for(const r of selected){const label=channelNames[r.channel]||r.channel; channels.set(label,(channels.get(label)||0)+1);}
  const sorted=[...channels].sort((a,b)=>b[1]-a[1]);
  const segments=sorted.slice(0,3).map(([label,count],i)=>({label,count,color:[BLUE,SLATE,PALE][i]}));
  if(sorted.length>3)segments.push({label:"Other",count:sorted.slice(3).reduce((n,[,c])=>n+c,0),color:"#98a5b7"});
  const next=bookings.filter(r=>r.status==="confirmed" && Date.parse(r.starts)>=Date.now()).sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts)).slice(0,4);
  const live=data.live?.agent;
  const chat=!!(live?.chat && data.capabilities.chat[live.chat_provider]);
  const voice=!!(live?.browser_voice && data.capabilities.voice);
  const activity=(priv ? data.audit : callbacks).slice(0,4).map((r:Obj,i:number)=>({
    id:String(r.id??i),title:priv?r.action:r.summary,detail:priv?r.item:r.status,
    time:when(r.created_at,zone),icon:!priv?PhoneCall:/booked|cancel|reschedul/i.test(r.action)?CalendarCheck2:/voice|publish/i.test(r.action)?Radio:Settings2
  }));
  return <div className="ds-overview">
      <OverviewToolbar name={cfg.name} date={new Date().toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:zone})} period={period} onPeriod={setPeriod} action="New appointment" onAction={book}/>
      <div className="overview-agenda">
      <section className="ds-card ds-schedule"><div className="ds-card-head"><h2><CalendarDays size={19}/>Upcoming appointments</h2><button onClick={()=>go("Appointments")}>View calendar</button></div>
        {next.length ? <ol className="visit-agenda">{next.map(r => <li key={r.id}>
          <button onClick={() => edit(r)}>
            <time dateTime={r.starts}><b>{localTime(r.starts,r.snapshot.timezone)}</b><small>{when(r.starts,r.snapshot.timezone)}</small></time>
            <span><strong dir="auto">{r.name}</strong><small>{r.snapshot.service} · {r.snapshot.stylist}</small></span>
            <ChevronRight size={17} aria-hidden="true"/>
          </button>
        </li>)}</ol>:<div className="agenda-empty"><CalendarCheck2 size={23}/><div><b>No upcoming appointments</b><p>New confirmed bookings will appear here.</p></div></div>}
      </section>
        <div className="ds-kpis">
          <StatCard label="Appointments" icon={CalendarDays} series={all} previous={prior(bookingDays)} comparison={comparison}/>
          <StatCard label="Confirmed" icon={CalendarCheck2} series={confirmed} previous={prior(confirmedDays)} comparison={comparison}/>
          <StatCard label="Callbacks" icon={PhoneCall} series={calls} previous={prior(callbackDays)} comparison={comparison}/>
        </div>
        <AnalyticsChart title="Booking activity" labels={days.map(d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",period==="month"?{day:"numeric",timeZone:"UTC"}:{weekday:"short",timeZone:"UTC"}))} series={[all,{...calls,color:SLATE}]}/>
        <ActivityList title={priv?"Recent activity":"Recent callbacks"} items={activity} empty="No recent activity." action={<button onClick={()=>go(priv?"Access & activity":"Inbox")}>View all</button>}/>
      </div>
      <aside className="overview-reception" aria-label="Reception overview">
      <InboxPreview callbacks={callbacks} failures={data.failures.length} branches={cfg.branches} zone={zone} open={()=>go("Inbox")}/>
      <ReceptionStatus status={published?"Published":"Draft"}
        metrics={[{label:"Web chat",value:chat?"Enabled":"Off"},{label:"Browser voice",value:voice?"Enabled":"Off"},{label:"Open callbacks",value:String(callbacks.filter(r=>r.status==="open").length)}]}
        footer={<>{priv && <button onClick={()=>go("Agent & channels")}><Settings2 size={14}/>Agent settings</button>}{priv && !data.capabilities.voice && data.capabilities.voice_preview ? <a href={`/book/${data.user.slug}?preview=true&voice`} target="_blank" rel="noreferrer">Test voice</a>:published && <a href={`/book/${data.user.slug}`} target="_blank" rel="noreferrer">Live booking page</a>}</>}/>
        <ChannelBreakdown title="Booking channels" segments={segments}/>
      </aside>
  </div>;
}
