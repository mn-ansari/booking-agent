"use client";
import { useState } from "react";
import { CalendarCheck2, CalendarDays, PhoneCall, Radio, Settings2 } from "lucide-react";
import { ActivityList, AnalyticsChart, CircularProgress, ReceptionStatus, StatCard, OverviewToolbar } from "./DashboardWidgets";
import { dayIn, localTime, type Obj } from "./lib";

const BLUE="#6686ed", PURPLE="#a08be3", CYAN="#44aabf";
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
const initials=(name:string)=>name.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase();

export default function DashboardOverview({data,go,edit,book}: {
  data:Obj; go:(page:string)=>void; edit:(record:Obj)=>void; book:()=>void;
}) {
  const [period,setPeriod]=useState("week");
  const [section, setSection] = useState("schedule");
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
  const all=series(bookingDays,"Appointments",BLUE), confirmed=series(confirmedDays,"Confirmed",PURPLE), calls=series(callbackDays,"Callbacks",CYAN);
  const prior=(dates:string[])=>dates.filter(d=>d>=previous && d<start).length;
  const selected=bookings.filter((_,i)=>bookingDays[i]>=start && bookingDays[i]<=days[days.length-1]);
  const channels=new Map<string,number>();
  for(const r of selected){const label=channelNames[r.channel]||r.channel; channels.set(label,(channels.get(label)||0)+1);}
  const sorted=[...channels].sort((a,b)=>b[1]-a[1]);
  const segments=sorted.slice(0,3).map(([label,count],i)=>({label,count,color:[BLUE,PURPLE,CYAN][i]}));
  if(sorted.length>3)segments.push({label:"Other",count:sorted.slice(3).reduce((n,[,c])=>n+c,0),color:"#98a5b7"});
  const next=bookings.filter(r=>r.status==="confirmed" && Date.parse(r.starts)>=Date.now()).sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts)).slice(0,4);
  const live=data.live?.agent;
  const chat=!!(live?.chat && data.capabilities.chat[live.chat_provider]);
  const voice=!!(live?.browser_voice && data.capabilities.voice);
  const activity=(priv ? data.audit : callbacks).slice(0,4).map((r:Obj,i:number)=>({
    id:String(r.id??i),title:priv?r.action:r.summary,detail:priv?r.item:r.status,
    time:when(r.created_at,zone),icon:!priv?PhoneCall:/booked|cancel|reschedul/i.test(r.action)?CalendarCheck2:/voice|publish/i.test(r.action)?Radio:Settings2
  }));
  return <div className="ds-overview" data-section={section}>
      <OverviewToolbar name={cfg.name} period={period} onPeriod={setPeriod} action="New appointment" onAction={book}/>
      <div className="ds-kpis">
        <StatCard label="Appointments" icon={CalendarDays} series={all} previous={prior(bookingDays)} comparison={comparison}/>
        <StatCard label="Confirmed" icon={CalendarCheck2} series={confirmed} previous={prior(confirmedDays)} comparison={comparison}/>
        <StatCard label="Callbacks" icon={PhoneCall} series={calls} previous={prior(callbackDays)} comparison={comparison}/>
      </div>
      <label className="ds-section-picker">Show
        <select value={section} onChange={e => setSection(e.target.value)} aria-label="Overview section">
          <option value="schedule">Upcoming appointments</option><option value="trend">Activity overview</option>
          <option value="channels">Booking channels</option><option value="reception">Reception</option>
          <option value="activity">{priv ? "Recent activity" : "Recent callbacks"}</option>
        </select>
      </label>
      <section className="ds-card ds-schedule"><div className="ds-card-head"><h2>Upcoming appointments</h2><button onClick={()=>go("Appointments")}>View calendar</button></div>
        {next.length ? <div className="ds-table-wrap"><table><thead><tr><th>Customer</th><th>Service</th><th>Date &amp; time</th><th>Stylist</th></tr></thead>
          <tbody>{next.map(r=><tr key={r.id}><td><button onClick={()=>edit(r)}><span className="ds-initial">{initials(r.name)}</span>{r.name}</button></td><td>{r.snapshot.service}</td><td>{when(r.starts,r.snapshot.timezone)} · {localTime(r.starts,r.snapshot.timezone)}</td><td>{r.snapshot.stylist}</td></tr>)}</tbody>
        </table></div>:<p className="ds-empty">No upcoming appointments.</p>}
      </section>
        <AnalyticsChart title="Activity overview" labels={days.map(d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",period==="month"?{day:"numeric",timeZone:"UTC"}:{weekday:"short",timeZone:"UTC"}))} series={[all,{...calls,color:PURPLE}]}/>
        <CircularProgress title="Booking channels" label="bookings" segments={segments}/>
      <ReceptionStatus status={published?"Published":"Draft"}
        metrics={[{label:"Web chat",value:chat?"Enabled":"Off"},{label:"Browser voice",value:voice?"Enabled":"Off"},{label:"Open callbacks",value:String(callbacks.filter(r=>r.status==="open").length)}]}
        footer={<>{priv && <button onClick={()=>go("Agent & channels")}><Settings2 size={14}/>Agent settings</button>}{priv && !data.capabilities.voice && data.capabilities.voice_preview ? <a href={`/book/${data.user.slug}?preview=true&voice`} target="_blank" rel="noreferrer">Test voice</a>:published && <a href={`/book/${data.user.slug}`} target="_blank" rel="noreferrer">Live booking page</a>}</>}/>
      <ActivityList title={priv?"Recent activity":"Recent callbacks"} items={activity} empty="No recent activity." action={<button onClick={()=>go(priv?"Access & activity":"Inbox")}>View all</button>}/>
  </div>;
}
