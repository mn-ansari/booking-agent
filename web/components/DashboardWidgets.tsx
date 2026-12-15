"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
import { CalendarDays, ChevronDown, Plus, type LucideIcon } from "lucide-react";

export type Series = { label: string; values: number[]; color: string };
export type Segment = { label: string; count: number; color: string };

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

export function OverviewToolbar({ name, date, period, onPeriod, action, onAction }: {
  name: string; date: string; period: string; onPeriod: (p: string) => void; action: string; onAction: () => void;
}) {
  return <header className="ds-toolbar">
    <div><time>{date}</time><h1>{name}</h1></div>
    <div className="ds-actions"><label className="ds-select"><CalendarDays size={15}/><select aria-label="Dashboard period" value={period} onChange={e=>onPeriod(e.target.value)}>
      <option value="week">This week</option><option value="last">Last week</option><option value="month">This month</option>
    </select><ChevronDown size={13}/></label><button className="primary" onClick={onAction}><Plus size={15}/>{action}</button></div>
  </header>;
}

export function AnalyticsChart({ title, labels, series }: { title: string; labels: string[]; series: Series[] }) {
  const [mode, setMode] = useState("Daily");
  const [metric, setMetric] = useState(series[0].label);
  const selected = series.find(item => item.label === metric) || series[0];
  let running = 0;
  const values = selected.values.map(value => mode === "Daily" ? value : (running += value));
  const max = Math.max(1, ...values);
  return <section className="ds-card ds-chart">
    <div className="ds-card-head"><div><h2>{title}</h2><small>{selected.label} by day</small></div>
      <div className="chart-options"><select aria-label="Chart metric" value={metric} onChange={event => setMetric(event.target.value)}>
        {series.map(item => <option key={item.label}>{item.label}</option>)}</select>
        <select aria-label="Chart view" value={mode} onChange={event => setMode(event.target.value)}><option>Daily</option><option>Cumulative</option></select>
      </div>
    </div>
    <ol className="booking-bars" aria-label={title}>{values.map((value,index) =>
      <li key={index} title={labels[index] + " · " + value}><span className="bar-track">
        <i style={{height: (value / max * 100) + "%"}}/></span>
        <small aria-hidden="true">{values.length <= 7 || index % 7 === 0 ? labels[index] : ""}</small>
        <span className="sr-only">{labels[index]}: {value}</span>
      </li>)}</ol>
  </section>;
}

export function ChannelBreakdown({ title, segments }: { title: string; segments: Segment[] }) {
  const total = segments.reduce((n,s)=>n+s.count,0);
  return <section className="ds-card ds-ring-card"><div className="ds-card-head"><h2>{title}</h2></div>
    {total ? <div className="channel-body"><div className="channel-meter" aria-hidden="true">
      {segments.map(s => <i key={s.label} style={{flex:s.count,background:s.color}}/>)}</div>
      <dl>{segments.map(s => <div key={s.label}><dt>{s.label}</dt><dd>{Math.round(s.count*100/total)}%</dd></div>)}</dl></div>
      : <p className="ds-empty">No bookings in this period.</p>}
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
