import { pageKey } from './stats';
import type { PvDay, PvSite } from './types';

/** A Google service account key (the JSON file from Google Cloud), stored server side only. */
export interface Ga4Key { clientEmail: string; privateKey: string; projectId?: string }

/** POST a GA4 Data API call for a property (e.g. ":batchRunReports") and return the JSON. */
export type Ga4Call = (key: Ga4Key, propertyId: string, method: string, body: object) => Promise<Record<string, unknown>>;

/** Reads the service account JSON someone pasted in. */
export function parseGa4Key(text: string): Ga4Key {
  let j: Record<string, unknown>;
  try { j = JSON.parse(text); } catch { throw new Error('That isn’t the JSON key file. Open the downloaded .json file and paste everything in it.'); }
  const clientEmail = String(j.client_email ?? ''), privateKey = String(j.private_key ?? '');
  if (j.type !== 'service_account' || !clientEmail.endsWith('.gserviceaccount.com') || !privateKey.includes('PRIVATE KEY')) {
    throw new Error('That JSON isn’t a service account key. In Google Cloud, create a key of type JSON for the service account.');
  }
  return { clientEmail, privateKey, projectId: j.project_id ? String(j.project_id) : undefined };
}

export const cleanPropertyId = (s: string) => String(s ?? '').trim().replace(/^properties\//, '');

type Row = { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] };
type Report = { rows?: Row[] };
const d = (r: Row, i: number) => r.dimensionValues?.[i]?.value ?? '';
const m = (r: Row, i: number) => Number(r.metricValues?.[i]?.value) || 0;

/** The five reports behind the traffic panel, in one request. */
export function ga4Requests(from: string, to: string) {
  const dateRanges = [{ startDate: from, endDate: to }];
  return {
    requests: [
      { dateRanges, metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }] },
      { dateRanges, dimensions: [{ name: 'date' }], metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }], limit: 1000 },
      { dateRanges, dimensions: [{ name: 'hostName' }, { name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 250 },
      { dateRanges, dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'totalUsers' }], orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }], limit: 8 },
      { dateRanges, dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'totalUsers' }] },
    ],
  };
}

export interface Ga4Data {
  views: number;
  visitors: number;
  days: PvSite[];
  pages: PvDay[];
  sources: { name: string; visitors: number }[];
  mobileShare: number | null;
  hosts: string[];
}

/** Turns GA4's answer into the same shapes the tracking code produces. */
export function readGa4(clientId: string, from: string, out: Record<string, unknown>): Ga4Data {
  const reports = (out.reports as Report[] | undefined) ?? [];
  const [tot, byDay, byPage, bySource, byDevice] = reports.map((r) => r.rows ?? []);
  const days: PvSite[] = (byDay ?? []).map((r) => {
    const raw = d(r, 0);
    return { clientId, date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`, views: m(r, 0), visitors: m(r, 1), mobile: 0, sources: {} };
  });
  const merged = new Map<string, PvDay>();
  for (const r of byPage ?? []) {
    const key = pageKey(`https://${d(r, 0)}${d(r, 1)}`);
    if (!key) continue;
    const p = merged.get(key) ?? { clientId, date: from, page: key, views: 0, visitors: 0 };
    p.views += m(r, 0); p.visitors += m(r, 1);
    merged.set(key, p);
  }
  const devices = byDevice ?? [];
  const allUsers = devices.reduce((s, r) => s + m(r, 0), 0);
  const mobile = devices.filter((r) => /mobile|tablet/i.test(d(r, 0))).reduce((s, r) => s + m(r, 0), 0);
  const sources = (bySource ?? []).map((r) => ({ name: d(r, 0) === '(direct)' ? 'Direct' : d(r, 0) || 'Unknown', visitors: m(r, 0) }));
  return {
    views: tot?.[0] ? m(tot[0], 0) : 0,
    visitors: tot?.[0] ? m(tot[0], 1) : 0,
    days,
    pages: [...merged.values()],
    sources,
    mobileShare: allUsers ? mobile / allUsers : null,
    hosts: [...new Set([...merged.keys()].map((k) => k.split('/')[0]))].filter((h) => h && h !== '(not set)'),
  };
}
