import type { Lead } from '../types';
import type { PvDay, PvInfo, PvSite, TrafficPage, TrafficReport } from './types';

/** "https://www.Example.com/Quiz/?x=1#a" -> "example.com/quiz" (home is "example.com/"). */
export function pageKey(url: string): string | null {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    let path = u.pathname.toLowerCase().replace(/\/index\.html?$/, '/').replace(/\.html?$/, '');
    if (path.length > 1) path = path.replace(/\/+$/, '');
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path || '/'}`.slice(0, 300);
  } catch { return null; }
}

/** Every web form submission a lead made: page and time. */
function submissions(l: Lead): { page: string; at: string }[] {
  const out = (l.submissions ?? []).filter((s) => s.page).map((s) => ({ page: s.page!, at: s.at }));
  if (!out.length && l.page && l.firstSeen) out.push({ page: l.page, at: l.firstSeen });
  return out;
}

export function trafficReport(days: PvDay[], site: PvSite[], leads: Lead[], info: PvInfo | null, from: string, to: string): TrafficReport {
  const pages = new Map<string, TrafficPage>();
  const dayMap = new Map<string, { date: string; views: number; visitors: number; optins: number }>();
  // The chart covers at most the last 400 days of the range.
  const chartFrom = new Date(Math.max(Date.parse(`${from}T12:00:00Z`), Date.parse(`${to}T12:00:00Z`) - 399 * 864e5));
  for (let d = chartFrom; d.toISOString().slice(0, 10) <= to && dayMap.size < 400; d = new Date(d.getTime() + 864e5)) {
    const k = d.toISOString().slice(0, 10); dayMap.set(k, { date: k, views: 0, visitors: 0, optins: 0 });
  }
  for (const d of days) {
    if (d.date < from || d.date > to) continue;
    const p = pages.get(d.page) ?? { page: d.page, label: d.page, title: d.title, views: 0, visitors: 0, optins: 0, conversion: null };
    p.views += d.views; p.visitors += d.visitors; if (d.title) p.title = d.title;
    pages.set(d.page, p);
  }
  let views = 0, visitors = 0, mobile = 0;
  const src = new Map<string, number>();
  for (const s of site) {
    if (s.date < from || s.date > to) continue;
    views += s.views; visitors += s.visitors; mobile += s.mobile;
    const day = dayMap.get(s.date); if (day) { day.views += s.views; day.visitors += s.visitors; }
    for (const [k, n] of Object.entries(s.sources ?? {})) src.set(k, (src.get(k) ?? 0) + n);
  }
  // Opt-ins: people who sent a form on the site in the range, counted once per page.
  const fromT = `${from}T00:00:00`, toT = `${to}T23:59:59.999Z`;
  const hosts = new Set(info?.hosts ?? []);
  let optins = 0;
  for (const l of leads) {
    const hits = submissions(l).filter((s) => s.at >= fromT && s.at <= toT);
    let counted = false;
    const seen = new Set<string>();
    for (const s of hits) {
      const key = pageKey(s.page);
      if (!key) continue;
      const host = key.split('/')[0];
      if (hosts.size && !hosts.has(host) && !pages.has(key)) continue;
      if (!counted) {
        optins++; counted = true;
        const day = dayMap.get(s.at.slice(0, 10)); if (day) day.optins++;
      }
      if (seen.has(key)) continue;
      seen.add(key);
      const p = pages.get(key) ?? { page: key, label: key, views: 0, visitors: 0, optins: 0, conversion: null };
      p.optins++; pages.set(key, p);
    }
  }
  const oneHost = new Set([...pages.keys()].map((k) => k.split('/')[0])).size <= 1;
  const list = [...pages.values()].map((p) => ({
    ...p,
    label: oneHost ? p.page.slice(p.page.indexOf('/')) || '/' : p.page,
    conversion: p.visitors ? p.optins / p.visitors : null,
  })).sort((a, b) => b.visitors - a.visitors || b.optins - a.optins);
  return {
    source: 'code' as const, from, to, views, visitors, optins,
    conversion: visitors ? optins / visitors : null,
    mobileShare: visitors ? mobile / visitors : null,
    pages: list,
    sources: [...src.entries()].map(([name, n]) => ({ name, visitors: n })).sort((a, b) => b.visitors - a.visitors).slice(0, 8),
    days: [...dayMap.values()],
    info,
  };
}
