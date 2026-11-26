"use client";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CalendarDays, ChevronDown, Plus, type LucideIcon } from "lucide-react";

export type Series = { label: string; values: number[]; color: string };
export type Segment = { label: string; count: number; color: string };

function points(values: number[], width: number, height: number, max: number) {
  return values.map((v, i) => [i * width / Math.max(1, values.length - 1), height - v / max * height]);
}

function curve(coords: number[][]) {
  return coords.reduce((d, [x, y], i) => {
    if (!i) return `M ${x} ${y}`;
    const [lastX, lastY] = coords[i - 1];
    const mid = (x + lastX) / 2;
    return `${d} C ${mid} ${lastY}, ${mid} ${y}, ${x} ${y}`;
  }, "");
}

export function StatCard({ label, icon: Icon, series, previous, comparison }: {
  label: string; icon: LucideIcon; series: Series; previous: number; comparison: string;
}) {
  const total = series.values.reduce((sum, v) => sum + v, 0);
  const diff = total - previous;
  const change = previous ? Math.round(100 * diff / previous) : diff;
  const display = (change > 0 ? "+" : "") + change + (previous || !diff ? "%" : "");
  return <article className="ds-card ds-stat" style={{"--metric-color": series.color} as CSSProperties}>
    <div className="ds-stat-label"><span className="ds-icon-tile"><Icon size={16}/></span>{label}</div>
    <div className="ds-stat-value"><strong>{total.toLocaleString()}</strong></div>
    <div className="ds-comparison"><b>{display}</b> {comparison}</div>
  </article>;
}

export function OverviewToolbar({ name, period, onPeriod, action, onAction }: {
  name: string; period: string; onPeriod: (p: string) => void; action: string; onAction: () => void;
}) {
  return <header className="ds-toolbar">
    <h1>{name}</h1>
    <div className="ds-actions"><label className="ds-select"><CalendarDays size={15}/><select aria-label="Dashboard period" value={period} onChange={e=>onPeriod(e.target.value)}>
      <option value="week">This week</option><option value="last">Last week</option><option value="month">This month</option>
    </select><ChevronDown size={13}/></label><button className="primary" onClick={onAction}><Plus size={15}/>{action}</button></div>
  </header>;
}

export function AnalyticsChart({ title, labels, series }: { title: string; labels: string[]; series: Series[] }) {
  const [mode, setMode] = useState("Daily");
  const id = useId();
  const plot = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({width:364,height:156});
  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      if (width > 34 && height > 38) setSize({width, height});
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const lines = series.map(s => {
    let running = 0;
    return {...s, values: s.values.map(v => mode === "Daily" ? v : (running += v))};
  });
  const step = Math.max(1, Math.ceil(Math.max(...lines.flatMap(s=>s.values)) / 3));
  const width = size.width - 34, height = size.height - 38;
  return <section className="ds-card ds-chart">
    <div className="ds-card-head"><h2>{title}</h2><label className="ds-select small"><select aria-label="Chart view" value={mode} onChange={e=>setMode(e.target.value)}><option>Daily</option><option>Cumulative</option></select><ChevronDown size={12}/></label></div>
    <div className="ds-legend">{series.map(s=><span key={s.label}><i style={{background:s.color}}/>{s.label}</span>)}</div>
    <svg ref={plot} className="ds-plot" role="img" aria-label={title + ", " + mode} viewBox={`0 0 ${size.width} ${size.height}`}>
      <defs>{lines.map((s,i)=><linearGradient key={s.label} id={id+i} x1="0" x2="0" y1="0" y2="1"><stop stopColor={s.color} stopOpacity=".28"/><stop offset="1" stopColor={s.color} stopOpacity=".01"/></linearGradient>)}</defs>
      <g transform="translate(23 9)">
      {[0,1,2,3].map(i=><g key={i}><line x1="0" x2={width} y1={height*i/3} y2={height*i/3} stroke="#e4e8f4" strokeDasharray="3 4"/><text x="-9" y={height*i/3+4} textAnchor="end">{(3-i)*step}</text></g>)}
      {lines.map((s,i)=>{
        const coordinates=points(s.values,width,height,step*3), d=curve(coordinates);
        return <g key={s.label}><path d={d+` L ${width} ${height} L 0 ${height} Z`} fill={`url(#${id+i})`}/><path className="ds-line" d={d} fill="none" stroke={s.color} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
          {coordinates.map(([x,y],j)=><circle key={j} cx={x} cy={y} r={labels.length>8 && !s.values[j] ? 1 : 3} fill="white" stroke={s.color} strokeWidth="1.5"><title>{labels[j]} · {s.label} · {s.values[j]}</title></circle>)}</g>;
      })}
      {labels.map((label,i)=>(labels.length<=7 || i%7===0) && <text key={i} x={i*width/(labels.length-1)} y={height+21} textAnchor={i===0?"start":i===labels.length-1?"end":"middle"}>{label}</text>)}
      </g>
    </svg>
  </section>;
}

export function CircularProgress({ title, label, segments }: { title: string; label: string; segments: Segment[] }) {
  const total = segments.reduce((n,s)=>n+s.count,0);
  let end = 0;
  const stops = segments.filter(s=>s.count).map(s=>{
    const start=end; end+=s.count/total*360;
    return `${s.color} ${start}deg ${end}deg`;
  });
  return <section className="ds-card ds-ring-card"><h2>{title}</h2>
    <div className="ds-ring" style={{background:total ? `conic-gradient(from -90deg, ${stops.join(",")})` : "#e8eaf6"}}>
      <div><strong>{total}</strong><small>{label}</small></div>
    </div>
    <div className="ds-breakdown">{segments.map(s=><div key={s.label}><span><i style={{background:s.color}}/>{s.label}</span><b>{total?Math.round(s.count*100/total):0}%</b></div>)}</div>
  </section>;
}

export function ReceptionStatus({ status, metrics, footer }: {
  status: string; metrics: { label: string; value: string }[]; footer: ReactNode;
}) {
  return <section className="ds-card ds-reception">
    <div className="ds-card-head"><h2>Reception</h2><small>{status}</small></div>
    <dl>{metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>
    <div className="ds-feature-foot">{footer}</div>
  </section>;
}

export function ActivityList({title,items,action,empty}: {title:string;items:{id:string;title:string;detail:string;time:string;icon:LucideIcon}[];action:ReactNode;empty:string}) {
  return <section className="ds-card ds-activity"><div className="ds-card-head"><h2>{title}</h2>{action}</div>
    {items.length ? <ul>{items.map(({id,title,detail,time,icon:Icon})=><li key={id}><span className="ds-event-icon"><Icon size={16}/></span><div><strong>{title}</strong><small>{detail}</small></div><time>{time}</time></li>)}</ul>:<p className="ds-empty">{empty}</p>}
  </section>;
}
