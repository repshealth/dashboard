'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { backend } from '@/lib/backend';
import { fmtWhen } from '@/lib/format';
import type { TrafficOverview, TrafficOverviewClient } from '@/lib/traffic/types';

type Range = '7' | '30' | '90';
type SortKey = 'name' | 'views' | 'visitors' | 'optins' | 'conversion';
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (d?: string) => (d ? `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}` : '');
const int = (n: number) => Math.round(n).toLocaleString('en-GB');
const pct = (x: number | null) => (x == null || !isFinite(x) ? '–' : `${(x * 100).toFixed(1)}%`);

/** Change against the period before, as an arrow and percentage. */
function Delta({ now, before }: { now: number | null; before: number | null }) {
  if (now == null || before == null || !before) return <span className="mo-d">{now && !before ? 'new' : ''}</span>;
  const ch = (now - before) / before;
  if (Math.abs(ch) < 0.005) return <span className="mo-d">no change</span>;
  return <span className={`mo-d ${ch > 0 ? 'good' : 'bad'}`}>{ch > 0 ? '▲' : '▼'} {Math.abs(ch * 100).toFixed(0)}%</span>;
}

/**
 * REPS only: every client's website in one place (from GA4 or the REPS tracking code): views,
 * visitors, opt-ins and conversion against the period before, with a client filter.
 */
export default function WebsiteOverviewPage() {
  const [range, setRange] = useState<Range>('30');
  const [o, setO] = useState<TrafficOverview | null>(null);
  const [err, setErr] = useState('');
  const [only, setOnly] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'visitors', desc: true });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    setO(null); setErr('');
    backend.getTrafficOverview(daysAgo(Number(range) - 1), today()).then(setO).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the overview.'));
  }, [range]);

  const shown = useMemo(() => (o ? o.clients.filter((c) => !only || c.clientId === only) : []), [o, only]);

  const t = useMemo(() => {
    const sum = (f: (c: TrafficOverviewClient) => number) => shown.reduce((s, c) => s + f(c), 0);
    const views = sum((c) => c.views), visitors = sum((c) => c.visitors), optins = sum((c) => c.optins);
    const p = { views: sum((c) => c.prev.views), visitors: sum((c) => c.prev.visitors), optins: sum((c) => c.prev.optins) };
    const dayMap = new Map<string, { date: string; views: number; visitors: number; optins: number }>();
    for (const c of shown) for (const d of c.days) {
      const x = dayMap.get(d.date) ?? { date: d.date, views: 0, visitors: 0, optins: 0 };
      x.views += d.views; x.visitors += d.visitors; x.optins += d.optins; dayMap.set(d.date, x);
    }
    const mobileW = shown.filter((c) => c.mobileShare != null);
    const mobile = mobileW.length ? mobileW.reduce((s, c) => s + (c.mobileShare ?? 0) * c.visitors, 0) / Math.max(1, mobileW.reduce((s, c) => s + c.visitors, 0)) : null;
    const src = new Map<string, number>();
    // GA4 says "instagram", the tracking code "instagram.com": count them as one.
    const tidy = (n: string) => { const k = n.toLowerCase().replace(/^(l|m|lm|www)\./, '').replace(/\.(com|co\.uk|net)$/, ''); return k === 'direct' ? 'Direct' : k; };
    for (const c of shown) for (const x of c.sources) { const k = tidy(x.name); src.set(k, (src.get(k) ?? 0) + x.visitors); }
    return {
      views, visitors, optins, conversion: visitors ? optins / visitors : null,
      prev: { ...p, conversion: p.visitors ? p.optins / p.visitors : null },
      days: [...dayMap.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
      mobile, sources: [...src.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 6),
    };
  }, [shown]);

  const attention = useMemo(() => {
    const out: { client: string; id: string; text: string; tone: 'bad' | 'warn' }[] = [];
    const stale = Date.now() - 3 * 864e5;
    for (const c of shown) {
      if (c.error) out.push({ client: c.name, id: c.clientId, tone: 'bad', text: `GA4: ${c.error.slice(0, 140)}` });
      if (c.source === 'code' && c.lastViewAt && Date.parse(c.lastViewAt) < stale) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: `No views since ${fmtWhen(c.lastViewAt)}. Check the tracking code is still on the site.` });
      if (c.visitors >= 100 && !c.optins) out.push({ client: c.name, id: c.clientId, tone: 'bad', text: `${int(c.visitors)} visitors and no opt-ins. Check the site's forms send leads to the dashboard.` });
      if (c.conversion != null && c.prev.conversion != null && c.prev.optins >= 3 && c.conversion < c.prev.conversion * 0.7) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: `Conversion down from ${pct(c.prev.conversion)} to ${pct(c.conversion)}` });
      if (c.prev.visitors >= 50 && c.visitors < c.prev.visitors * 0.5) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: `Visitors down ${Math.round((1 - c.visitors / c.prev.visitors) * 100)}% on the period before` });
    }
    return out;
  }, [shown]);

  const rows = useMemo(() => {
    const val = (c: TrafficOverviewClient): number | string => (sort.key === 'name' ? c.name.toLowerCase() : sort.key === 'conversion' ? c.conversion ?? -1 : c[sort.key]);
    return [...shown].sort((a, b) => { const x = val(a), y = val(b); const r = x < y ? -1 : x > y ? 1 : 0; return sort.desc ? -r : r; });
  }, [shown, sort]);

  const pages = useMemo(() => shown.flatMap((c) => c.pages.map((p) => ({ ...p, client: c.name, clientId: c.clientId, multi: c.hosts.length > 1 })))
    .sort((a, b) => b.visitors - a.visitors || b.optins - a.optins).slice(0, only ? 20 : 12), [shown, only]);
  const bestPages = useMemo(() => shown.flatMap((c) => c.pages.filter((p) => p.optins >= 2 && p.visitors >= 20).map((p) => ({ ...p, client: c.name })))
    .sort((a, b) => (b.conversion ?? 0) - (a.conversion ?? 0)).slice(0, 5), [shown]);

  const th = (key: SortKey, label: string, num = true) => (
    <th className={num ? 'num' : ''} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="mo-sort" onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'name' })}>{label}{sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}</button>
    </th>
  );

  const max = Math.max(1, ...t.days.map((d) => d.visitors));
  const step = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw || 1)); return Math.max(1, Math.ceil(raw / p) * p); })();
  const top = step * 4;
  const n = t.days.length;
  const hd = hover != null ? t.days[hover] : null;
  const picked = o?.clients.find((c) => c.clientId === only);
  const ga4Count = shown.filter((c) => c.source === 'ga4').length;

  return (
    <div className="view">
      <header>
        <div>
          <h1>Website overview</h1>
          <p className="sub">{only && picked ? `${picked.name}'s website, against the period before.` : 'Every client’s website together: views, visitors, opt-ins and conversion, against the period before.'}</p>
        </div>
        <div className="actions mo-actions">
          <select className="ob-input mo-pick" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Client">
            <option value="">All clients{o ? ` (${o.clients.length})` : ''}</option>
            {o?.clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.name}</option>)}
          </select>
        </div>
      </header>

      <div className="tk-bar">
        <div className="seg" role="tablist" aria-label="Date range">
          {([['7', '7 days'], ['30', '30 days'], ['90', '90 days']] as [Range, string][]).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>
          ))}
        </div>
        {o && <span className="fn-range">{fmtDay(o.from)} to {fmtDay(o.to)} · compared with {fmtDay(o.prevFrom)} to {fmtDay(o.prevTo)}</span>}
      </div>

      {err ? <div className="form-msg err">{err}</div> : !o ? <div className="loading">Loading every client’s website…</div> : !o.clients.length ? (
        <div className="sv-empty">
          <span className="stbadge st-build">No website numbers yet</span>
          <div className="sv-et">Connect clients’ websites first</div>
          <p>On a client&apos;s Leads tab, set up website traffic with GA4 or the REPS tracking code. Their numbers then come together here.</p>
        </div>
      ) : (
        <>
          <div className="kpis">
            <div className="kpi"><div className="l">PAGE VIEWS</div><div className="v">{int(t.views)}</div><Delta now={t.views} before={t.prev.views} /></div>
            <div className="kpi"><div className="l">UNIQUE VISITORS</div><div className="v">{int(t.visitors)}</div><Delta now={t.visitors} before={t.prev.visitors} /></div>
            <div className="kpi"><div className="l">OPT-INS</div><div className="v">{int(t.optins)}</div><Delta now={t.optins} before={t.prev.optins} /></div>
            <div className="kpi"><div className="l">CONVERSION RATE</div><div className="v">{pct(t.conversion)}</div><Delta now={t.conversion} before={t.prev.conversion} /></div>
            <div className="kpi"><div className="l">ON A PHONE</div><div className="v">{t.mobile == null ? '–' : `${Math.round(t.mobile * 100)}%`}</div><span className="mo-d">of visitors</span></div>
          </div>

          <div className="mo-cols">
            <section className="fn-panel" aria-label="Visitors by day">
              <div className="fn-ph">Visitors by day{!only && ` · ${shown.length} site${shown.length === 1 ? '' : 's'}`}</div>
              <div className="fn-chart" onMouseLeave={() => setHover(null)}>
                <div className="fn-axis" aria-hidden="true">{[4, 3, 2, 1, 0].map((k) => <span key={k}>{int(step * k)}</span>)}</div>
                <div className="fn-plot" style={{ height: 150 }}>
                  {[0, 1, 2, 3, 4].map((k) => <div key={k} className="fn-grid-l" style={{ bottom: `${k * 25}%` }} />)}
                  <div className="fn-bars" role="img" aria-label={`Visitors per day from ${fmtDay(o.from)} to ${fmtDay(o.to)}`}>
                    {t.days.map((d, i) => (
                      <div key={d.date} className={`fn-col${hover === i ? ' on' : ''}`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${fmtDay(d.date)}: ${d.visitors} visitors, ${d.optins} opt-ins`}>
                        <i style={{ height: `${(d.visitors / top) * 100}%` }} />
                      </div>
                    ))}
                  </div>
                  {hd && hover != null && (
                    <div className="fn-tip" style={{ left: `${Math.min(85, Math.max(15, ((hover + 0.5) / n) * 100))}%` }}>
                      <b>{fmtDay(hd.date)}</b><span>{int(hd.visitors)} visitors · {int(hd.views)} views</span><span>{hd.optins} opt-in{hd.optins === 1 ? '' : 's'}</span>
                    </div>
                  )}
                </div>
                <div className="fn-xl" aria-hidden="true">{t.days.map((d, i) => <span key={d.date}>{n <= 10 || i === 0 || i === n - 1 || i % Math.ceil(n / 7) === 0 ? fmtDay(d.date) : ''}</span>)}</div>
              </div>
              {t.sources.length > 0 && <p className="ap-hint wo-src">Top sources: {t.sources.map((s) => `${s.name} ${int(s.n)}`).join(' · ')}</p>}
            </section>
            <section className="fn-panel" aria-label="Needs a look">
              <div className="fn-ph">Needs a look<span className="ad-ph-n">{attention.length || ''}</span></div>
              {!attention.length ? <p className="cm-none">Nothing stands out. Every site is sending numbers and no conversion rate dropped sharply.</p> : (
                <ul className="mo-att">
                  {attention.map((a, i) => (
                    <li key={i} className={a.tone}>
                      {!only ? <button type="button" className="ob-link" onClick={() => setOnly(a.id)}>{a.client}</button> : <b>{a.client}</b>}
                      <span>{a.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              {bestPages.length > 0 && (
                <>
                  <div className="fn-ph wo-best">Best converting pages</div>
                  <ul className="wo-best-l">
                    {bestPages.map((p) => <li key={p.client + p.page}><span title={p.page}>{p.label}</span>{!only && <em>{p.client}</em>}<b>{pct(p.conversion)}</b></li>)}
                  </ul>
                </>
              )}
            </section>
          </div>

          {!only && (
            <section className="fn-panel" aria-label="Clients">
              <div className="fn-ph">Clients<span className="ad-ph-n">Click a client to see them on their own</span></div>
              <div className="ad-scroll">
                <table className="ad-table mo-table">
                  <thead><tr>{th('name', 'CLIENT', false)}{th('views', 'VIEWS')}{th('visitors', 'VISITORS')}{th('optins', 'OPT-INS')}{th('conversion', 'CONVERSION')}<th>SOURCE</th></tr></thead>
                  <tbody>
                    {rows.map((c) => (
                      <tr key={c.clientId} className="ad-row" onClick={() => setOnly(c.clientId)}>
                        <td><span className="mo-name">{c.name}</span>{c.hosts[0] && <span className="wo-host">{c.hosts.join(', ')}</span>}</td>
                        <td className="num">{int(c.views)} <Delta now={c.views} before={c.prev.views} /></td>
                        <td className="num">
                          <b>{int(c.visitors)}</b> <Delta now={c.visitors} before={c.prev.visitors} />
                          <span className="mo-share"><i style={{ width: `${t.visitors ? (c.visitors / t.visitors) * 100 : 0}%` }} /></span>
                        </td>
                        <td className="num">{int(c.optins)} <Delta now={c.optins} before={c.prev.optins} /></td>
                        <td className="num"><b>{pct(c.conversion)}</b> <Delta now={c.conversion} before={c.prev.conversion} /></td>
                        <td className="mo-sync">{c.error ? <span className="mc-err">GA4 error</span> : c.source === 'ga4' ? 'GA4' : c.lastViewAt ? `Tracking code · ${fmtWhen(c.lastViewAt)}` : 'Tracking code'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="fn-panel" aria-label="Top pages">
            <div className="fn-ph">{only ? 'Pages' : 'Top pages across clients'}</div>
            {!pages.length ? <p className="cm-none">No page views in this range.</p> : (
              <div className="ad-scroll">
                <table className="ad-table st-tr-t">
                  <thead><tr><th>PAGE</th>{!only && <th>CLIENT</th>}<th className="num">VIEWS</th><th className="num">VISITORS</th><th className="num">OPT-INS</th><th className="num">CONVERSION</th></tr></thead>
                  <tbody>
                    {pages.map((p) => (
                      <tr key={p.clientId + p.page}>
                        <td><span className="st-tr-p" title={p.page}>{p.multi ? p.page : p.label}</span>{p.title && <span className="st-tr-pt">{p.title}</span>}</td>
                        {!only && <td><button type="button" className="ob-link mo-cl" onClick={() => setOnly(p.clientId)}>{p.client}</button></td>}
                        <td className="num">{int(p.views)}</td>
                        <td className="num">{int(p.visitors)}</td>
                        <td className="num">{p.optins ? <b>{p.optins}</b> : '–'}</td>
                        <td className="num">{p.optins && p.visitors ? <b>{pct(p.conversion)}</b> : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {only && <p className="ap-hint"><Link className="ob-link" href="/leads">Open this client&apos;s Leads</Link> for their leads alongside these numbers (switch to them in the client menu).</p>}
          </section>
          <p className="ap-hint">Visitors: GA4 counts each person once across the range{ga4Count ? '' : ' (no GA4 clients in view)'}; the REPS tracking code counts each person once a day. Opt-ins always come from the dashboard&apos;s own leads.</p>
        </>
      )}
    </div>
  );
}
