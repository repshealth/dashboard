import type { DocStore as Store } from '../backend/store';
import { sourceOf } from '../funnels/stats';
import { shortHash } from '../ads/hash';
import { pageKey } from './stats';
import type { PvDay, PvInfo, PvSite } from './types';

/**
 * A page view from a client's site-wide snippet ({ c: client id, u: page address, t: title }).
 * Adds to that day's totals for the page and the site; a visitor is counted once per page per day.
 */
export async function recordSiteHit(store: Store, b: Record<string, unknown>, v: string, now = new Date().toISOString()) {
  const clientId = String(b.c ?? '').slice(0, 64);
  const page = pageKey(String(b.u ?? ''));
  if (!clientId || !page) return;
  if (!(await store.get('client', clientId))) return;
  const date = now.slice(0, 10);
  const host = page.split('/')[0];
  const title = String(b.t ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || undefined;
  const meta = { clientId, sort: date };
  const pageId = `${clientId}~${date}~${shortHash(page)}`;
  const seenPage = `${pageId}~${v}`;
  const seenSite = `${clientId}~${date}~${v}`;
  const [newOnPage, newOnSite] = await Promise.all([
    store.get('pvseen', seenPage).then((x) => !x),
    store.get('pvseen', seenSite).then((x) => !x),
  ]);
  await Promise.all([
    newOnPage ? store.put('pvseen', seenPage, { t: 1 }, meta) : null,
    newOnSite ? store.put('pvseen', seenSite, { t: 1 }, meta) : null,
  ]);
  if (!(await store.get('pvday', pageId))) await store.put('pvday', pageId, { clientId, date, page, title, views: 0, visitors: 0 } satisfies PvDay, meta);
  await store.mutate<PvDay>('pvday', pageId, (d) => { d.views++; if (newOnPage) d.visitors++; if (title) d.title = title; }, () => meta);
  const siteId = `${clientId}~${date}`;
  if (!(await store.get('pvsite', siteId))) await store.put('pvsite', siteId, { clientId, date, views: 0, visitors: 0, mobile: 0, sources: {} } satisfies PvSite, meta);
  const source = sourceOf(String(b.r ?? ''), String(b.s ?? ''), host);
  const mobile = Number(b.w) > 0 && Number(b.w) < 768;
  await store.mutate<PvSite>('pvsite', siteId, (d) => {
    d.views++;
    if (newOnSite) {
      d.visitors++; if (mobile) d.mobile++;
      // A visitor moving between the client's own pages isn't a new source.
      if (source !== host && !source.endsWith(`.${host}`)) d.sources[source] = (d.sources[source] ?? 0) + 1;
    }
  }, () => meta);
  const info = await store.get<PvInfo>('pvinfo', clientId);
  if (!info) await store.put('pvinfo', clientId, { clientId, firstViewAt: now, lastViewAt: now, hosts: [host] } satisfies PvInfo, { clientId });
  else if (!info.hosts.includes(host) || Date.parse(now) - Date.parse(info.lastViewAt) > 5 * 60_000) {
    await store.mutate<PvInfo>('pvinfo', clientId, (x) => { x.lastViewAt = now; if (!x.hosts.includes(host)) x.hosts = [...x.hosts, host].slice(0, 20); }, () => ({ clientId }));
  }
}
