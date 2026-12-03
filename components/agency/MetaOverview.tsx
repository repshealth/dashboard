'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { backend } from '@/lib/backend';
import { fmtWhen } from '@/lib/format';
import { money } from '@/lib/stripe/types';
import { AD_STATUS, type MetaOverview, type MetaOverviewClient } from '@/lib/ads/types';

type Range = '7' | '30' | '90';
type SortKey = 'name' | 'spend' | 'leads' | 'cpl' | 'booked' | 'revenue' | 'roas' | 'ctr' | 'follows';
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = (d?: string) => (d ? `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}` : '');
const int = (n: number) => Math.round(n).toLocaleString('en-GB');
const pct = (x: number | null, dp = 2) => (x == null || !isFinite(x) ? '–' : `${(x * 100).toFixed(dp)}%`);
const ratio = (a: number, b: number) => (b ? a / b : null);

/** Change against the period before. good: whether up is good (spend is neither). */
function Delta({ now, before, good = 'up' }: { now: number | null; before: number | null; good?: 'up' | 'down' | 'none' }) {
  if (now == null || before == null || !before) return <span className="mo-d">{now && !before ? 'new' : ''}</span>;
  const ch = (now - before) / before;
  if (Math.abs(ch) < 0.005) return <span className="mo-d">no change</span>;
  const up = ch > 0;
  const tone = good === 'none' ? '' : (up === (good === 'up') ? ' good' : ' bad');
  return <span className={`mo-d${tone}`}>{up ? '▲' : '▼'} {Math.abs(ch * 100).toFixed(0)}%</span>;
}

/**
 * REPS only: every client's Meta ads in one place. All clients together, or one at a time, with
 * the change against the period before, a client comparison, the top campaigns and what needs a look.
 */
export default function MetaOverviewPage() {
  const [range, setRange] = useState<Range>('30');
  const [o, setO] = useState<MetaOverview | null>(null);
  const [err, setErr] = useState('');
  const [only, setOnly] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'spend', desc: true });
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    setO(null); setErr('');
    backend.getMetaOverview(daysAgo(Number(range) - 1), today()).then(setO).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the overview.'));
  }, [range]);

  const shown = useMemo(() => (o ? o.clients.filter((c) => !only || c.clientId === only) : []), [o, only]);
  const cur = (shown[0]?.currency ?? 'GBP').toLowerCase();
  const mixed = new Set(shown.map((c) => c.currency)).size > 1;
  const $ = (n: number | null) => (n == null || !isFinite(n) ? '–' : money(n, cur));

  const t = useMemo(() => {
    const sum = (f: (c: MetaOverviewClient) => number) => shown.reduce((s, c) => s + f(c), 0);
    const spend = sum((c) => c.totals.spend), impressions = sum((c) => c.totals.impressions), clicks = sum((c) => c.totals.clicks);
    const leads = sum((c) => c.out.leads), booked = sum((c) => c.out.booked), revenue = sum((c) => c.out.revenue), bought = sum((c) => c.out.bought);
    const results = sum((c) => c.totals.results), metaLeads = sum((c) => c.totals.metaLeads), follows = sum((c) => c.totals.follows);
    const p = { spend: sum((c) => c.prev.spend), leads: sum((c) => c.prev.leads), booked: sum((c) => c.prev.booked), revenue: sum((c) => c.prev.revenue), follows: sum((c) => c.prev.follows) };
    const dayMap = new Map<string, { date: string; spend: number; leads: number; clicks: number }>();
    for (const c of shown) for (const d of c.days) {
      const x = dayMap.get(d.date) ?? { date: d.date, spend: 0, leads: 0, clicks: 0 };
      x.spend += d.spend; x.leads += d.leads; x.clicks += d.clicks; dayMap.set(d.date, x);
    }
    return {
      spend, impressions, clicks, leads, booked, revenue, bought, results, metaLeads, follows, costPerFollow: ratio(spend, follows),
      cpl: ratio(spend, leads), roas: spend ? revenue / spend : null, ctr: ratio(clicks, impressions), cpc: ratio(spend, clicks), cpm: impressions ? (spend / impressions) * 1000 : null,
      costPerCall: ratio(spend, booked),
      prev: { ...p, cpl: ratio(p.spend, p.leads), roas: p.spend ? p.revenue / p.spend : null },
      days: [...dayMap.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    };
  }, [shown]);

  const attention = useMemo(() => {
    const out: { client: string; id: string; text: string; tone: 'bad' | 'warn' }[] = [];
    const stale = Date.now() - 48 * 3600e3;
    for (const c of shown) {
      if (c.lastSyncError) out.push({ client: c.name, id: c.clientId, tone: 'bad', text: `Meta sync failed: ${c.lastSyncError.slice(0, 120)}` });
      else if (c.linked && (!c.lastSyncAt || Date.parse(c.lastSyncAt) < stale)) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: c.lastSyncAt ? `Not synced since ${fmtWhen(c.lastSyncAt)}` : 'Linked but never synced' });
      if (c.totals.spend >= 50 && !c.out.leads) out.push({ client: c.name, id: c.clientId, tone: 'bad', text: `${money(c.totals.spend, c.currency.toLowerCase())} spent with no leads matched. Check the ads carry utm_campaign.` });
      if (c.out.cpl != null && c.prev.cpl != null && c.prev.leads >= 3 && c.out.cpl > c.prev.cpl * 1.3) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: `Cost per lead up ${Math.round((c.out.cpl / c.prev.cpl - 1) * 100)}% (${money(c.prev.cpl, c.currency.toLowerCase())} → ${money(c.out.cpl, c.currency.toLowerCase())})` });
      if (!c.totals.spend && c.prev.spend > 0) out.push({ client: c.name, id: c.clientId, tone: 'warn', text: 'Ads stopped spending in this period' });
    }
    return out;
  }, [shown]);

  const rows = useMemo(() => {
    const val = (c: MetaOverviewClient): number | string => {
      switch (sort.key) {
        case 'name': return c.name.toLowerCase();
        case 'spend': return c.totals.spend;
        case 'leads': return c.out.leads;
        case 'cpl': return c.out.cpl ?? Infinity;
        case 'booked': return c.out.booked;
        case 'revenue': return c.out.revenue;
        case 'roas': return c.out.roas ?? -1;
        case 'ctr': return c.totals.ctr ?? -1;
        case 'follows': return c.totals.follows;
      }
    };
    return [...shown].sort((a, b) => { const x = val(a), y = val(b); const r = x < y ? -1 : x > y ? 1 : 0; return sort.desc ? -r : r; });
  }, [shown, sort]);

  const campaigns = useMemo(() => shown.flatMap((c) => c.campaigns.map((k) => ({ ...k, client: c.name, clientId: c.clientId, cur: c.currency.toLowerCase() })))
    .sort((a, b) => b.spend - a.spend).slice(0, only ? 15 : 10), [shown, only]);

  const th = (key: SortKey, label: string, num = true) => (
    <th className={num ? 'num' : ''} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="mo-sort" onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'name' && key !== 'cpl' })}>{label}{sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}</button>
    </th>
  );

  const max = Math.max(1, ...t.days.map((d) => d.spend));
  const step = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw || 1)); return Math.max(1, Math.ceil(raw / p) * p); })();
  const top = step * 4;
  const n = t.days.length;
  const hd = hover != null ? t.days[hover] : null;
  const picked = o?.clients.find((c) => c.clientId === only);

  return (
    <div className="view">
      <header>
        <div>
          <h1>Meta ads overview</h1>
          <p className="sub">{only && picked ? `${picked.name}'s Meta ads, against the period before.` : 'Every client’s Meta ads together, against the period before. Pick a client to look at one on its own.'}</p>
        </div>
        <div className="actions mo-actions">
          <select className="ob-input mo-pick" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Client">
            <option value="">All clients{o ? ` (${o.clients.length})` : ''}</option>
            {o?.clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.name}</option>)}
          </select>
          <Link className="btn" href="/agency/meta">Meta connection</Link>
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

      {err ? <div className="form-msg err">{err}</div> : !o ? <div className="loading">Loading every client’s ads…</div> : !o.clients.length ? (
        <div className="sv-empty">
          <span className="stbadge st-build">No ad results yet</span>
          <div className="sv-et">Link clients to their ad accounts first</div>
          <p>Once clients are linked on the Meta connection page (or have an Ads Manager import), their results come together here.</p>
          <Link className="btn gold" href="/agency/meta">Go to Meta connection</Link>
        </div>
      ) : (
        <>
          {mixed && <p className="ap-hint">These clients use different currencies, so the totals add them together as they are.</p>}
          <div className="kpis mo-kpis">
            <div className="kpi"><div className="l">AMOUNT SPENT</div><div className="v">{$(t.spend)}</div><Delta now={t.spend} before={t.prev.spend} good="none" /></div>
            <div className="kpi"><div className="l">LEADS</div><div className="v">{int(t.leads)}</div><Delta now={t.leads} before={t.prev.leads} /></div>
            <div className="kpi"><div className="l">COST PER LEAD</div><div className="v">{$(t.cpl)}</div><Delta now={t.cpl} before={t.prev.cpl} good="down" /></div>
            <div className="kpi"><div className="l">CALLS BOOKED</div><div className="v">{int(t.booked)}</div><Delta now={t.booked} before={t.prev.booked} /></div>
            <div className="kpi"><div className="l">SALES</div><div className="v">{$(t.revenue)}</div><Delta now={t.revenue} before={t.prev.revenue} /></div>
            <div className="kpi"><div className="l">RETURN ON AD SPEND</div><div className="v">{t.roas == null ? '–' : `${t.roas.toFixed(2)}x`}</div><Delta now={t.roas} before={t.prev.roas} /></div>
          </div>
          <div className="ad-deliv seven">
            <div title="Instagram follows and Facebook Page likes from the ads"><span>New followers</span><b>{int(t.follows)}{t.costPerFollow != null ? <small> · {$(t.costPerFollow)} each</small> : null}</b><Delta now={t.follows} before={t.prev.follows} /></div>
            <div><span>Impressions</span><b>{int(t.impressions)}</b></div>
            <div><span>Link clicks</span><b>{int(t.clicks)}</b></div>
            <div><span>CTR</span><b>{pct(t.ctr)}</b></div>
            <div><span>CPC</span><b>{$(t.cpc)}</b></div>
            <div><span>CPM</span><b>{$(t.cpm)}</b></div>
            <div title="Meta's own count for each campaign's goal"><span>Meta results</span><b>{int(t.results)}</b></div>
          </div>

          <div className="mo-cols">
            <section className="fn-panel" aria-label="Spend by day">
              <div className="fn-ph">Spend by day{!only && ` · ${shown.length} client${shown.length === 1 ? '' : 's'}`}</div>
              <div className="fn-chart" onMouseLeave={() => setHover(null)}>
                <div className="fn-axis" aria-hidden="true">{[4, 3, 2, 1, 0].map((k) => <span key={k}>{$(step * k).replace(/\.00$/, '')}</span>)}</div>
                <div className="fn-plot" style={{ height: 150 }}>
                  {[0, 1, 2, 3, 4].map((k) => <div key={k} className="fn-grid-l" style={{ bottom: `${k * 25}%` }} />)}
                  <div className="fn-bars" role="img" aria-label={`Ad spend per day from ${fmtDay(o.from)} to ${fmtDay(o.to)}`}>
                    {t.days.map((d, i) => (
                      <div key={d.date} className={`fn-col${hover === i ? ' on' : ''}`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${fmtDay(d.date)}: ${$(d.spend)} spent, ${d.leads} leads`}>
                        <i style={{ height: `${(d.spend / top) * 100}%` }} />
                      </div>
                    ))}
                  </div>
                  {hd && hover != null && (
                    <div className="fn-tip" style={{ left: `${Math.min(85, Math.max(15, ((hover + 0.5) / n) * 100))}%` }}>
                      <b>{fmtDay(hd.date)}</b><span>{$(hd.spend)} spent</span><span>{hd.leads} lead{hd.leads === 1 ? '' : 's'} · {int(hd.clicks)} clicks</span>
                    </div>
                  )}
                </div>
                <div className="fn-xl" aria-hidden="true">{t.days.map((d, i) => <span key={d.date}>{n <= 10 || i === 0 || i === n - 1 || i % Math.ceil(n / 7) === 0 ? fmtDay(d.date) : ''}</span>)}</div>
              </div>
            </section>
            <section className="fn-panel" aria-label="Needs a look">
              <div className="fn-ph">Needs a look<span className="ad-ph-n">{attention.length || ''}</span></div>
              {!attention.length ? <p className="cm-none">Nothing stands out. Syncs are up to date and no cost per lead jumped.</p> : (
                <ul className="mo-att">
                  {attention.map((a, i) => (
                    <li key={i} className={a.tone}>
                      {!only ? <button type="button" className="ob-link" onClick={() => setOnly(a.id)}>{a.client}</button> : <b>{a.client}</b>}
                      <span>{a.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {!only && (
            <section className="fn-panel" aria-label="Clients">
              <div className="fn-ph">Clients<span className="ad-ph-n">Click a client to see them on their own</span></div>
              <div className="ad-scroll">
                <table className="ad-table mo-table">
                  <thead><tr>
                    {th('name', 'CLIENT', false)}{th('spend', 'SPENT')}{th('leads', 'LEADS')}{th('cpl', 'CPL')}{th('booked', 'CALLS')}{th('revenue', 'SALES')}{th('roas', 'ROAS')}{th('follows', 'FOLLOWERS')}{th('ctr', 'CTR')}<th>LAST SYNC</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((c) => {
                      const $c = (x: number | null) => (x == null || !isFinite(x) ? '–' : money(x, c.currency.toLowerCase()));
                      return (
                        <tr key={c.clientId} className="ad-row" onClick={() => setOnly(c.clientId)}>
                          <td><span className="mo-name">{c.name}</span>{!c.linked && <span className="mo-tag">CSV only</span>}</td>
                          <td className="num">
                            <b>{$c(c.totals.spend)}</b> <Delta now={c.totals.spend} before={c.prev.spend} good="none" />
                            <span className="mo-share"><i style={{ width: `${t.spend ? (c.totals.spend / t.spend) * 100 : 0}%` }} /></span>
                          </td>
                          <td className="num">{c.out.leads} <Delta now={c.out.leads} before={c.prev.leads} /></td>
                          <td className="num">{$c(c.out.cpl)} <Delta now={c.out.cpl} before={c.prev.cpl} good="down" /></td>
                          <td className="num">{c.out.booked}</td>
                          <td className="num">{c.out.revenue ? $c(c.out.revenue) : '–'}</td>
                          <td className="num">{c.out.roas == null ? '–' : `${c.out.roas.toFixed(2)}x`}</td>
                          <td className="num">{c.totals.follows ? int(c.totals.follows) : '–'} <Delta now={c.totals.follows} before={c.prev.follows} /></td>
                          <td className="num">{pct(c.totals.ctr)}</td>
                          <td className="mo-sync">{c.lastSyncError ? <span className="mc-err">Failed</span> : c.lastSyncAt ? fmtWhen(c.lastSyncAt) : c.linked ? 'Never' : 'Import'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="fn-panel" aria-label="Top campaigns">
            <div className="fn-ph">{only ? 'Campaigns' : 'Top campaigns across clients'}</div>
            {!campaigns.length ? <p className="cm-none">No campaign spend in this range.</p> : (
              <div className="ad-scroll">
                <table className="ad-table">
                  <thead><tr><th>CAMPAIGN</th>{!only && <th>CLIENT</th>}<th className="num">SPENT</th><th className="num">CTR</th><th className="num">META RESULTS</th><th className="num">LEADS</th><th className="num">CPL</th><th className="num">CALLS</th><th className="num">ROAS</th><th className="num">FOLLOWERS</th></tr></thead>
                  <tbody>
                    {campaigns.map((k) => (
                      <tr key={`${k.clientId}-${k.name}`}>
                        <td><span className="ad-name-t">{k.name}</span> <span className={`stbadge sm ${k.status === 'active' ? 'st-approved' : 'st-review'}`}>{AD_STATUS[k.status]}</span></td>
                        {!only && <td><button type="button" className="ob-link mo-cl" onClick={() => setOnly(k.clientId)}>{k.client}</button></td>}
                        <td className="num"><b>{money(k.spend, k.cur)}</b></td>
                        <td className="num">{pct(k.ctr)}</td>
                        <td className="num">{k.results ? int(k.results) : '–'}</td>
                        <td className="num">{k.leads}</td>
                        <td className="num">{k.cpl == null ? '–' : money(k.cpl, k.cur)}</td>
                        <td className="num">{k.booked}</td>
                        <td className="num">{k.roas == null ? '–' : `${k.roas.toFixed(2)}x`}</td>
                        <td className="num">{k.follows ? int(k.follows) : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {only && <p className="ap-hint"><Link className="ob-link" href="/ads">Open this client&apos;s Meta ads</Link> for ad sets, ads and day-by-day results (switch to them in the client menu).</p>}
          </section>
        </>
      )}
    </div>
  );
}
