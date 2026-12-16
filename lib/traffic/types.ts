/**
 * Website traffic for a whole client site (every page), from one tracking snippet. Kept as daily
 * totals per page rather than one record per view, so busy sites stay quick to report on.
 */
export interface PvDay {
  clientId: string;
  date: string; // YYYY-MM-DD (UTC)
  page: string; // "example.com/quiz"
  title?: string;
  views: number;
  /** People who saw this page that day (each counted once per day). */
  visitors: number;
}
export interface PvSite {
  clientId: string;
  date: string;
  views: number;
  visitors: number;
  mobile: number;
  sources: Record<string, number>;
}
export interface PvInfo { clientId: string; firstViewAt: string; lastViewAt: string; hosts: string[] }

export interface TrafficPage {
  page: string;
  label: string;
  title?: string;
  views: number;
  visitors: number;
  optins: number;
  conversion: number | null;
}
/** Where a client's traffic numbers come from: the REPS tracking code, or their own GA4. */
export interface TrafficSource { clientId: string; source: 'code' | 'ga4'; ga4PropertyId?: string; updatedAt: string }

/** One client in the agency's website overview: this range, the range before, and their top pages. */
export interface TrafficOverviewClient {
  clientId: string;
  name: string;
  source: 'code' | 'ga4';
  error?: string;
  hosts: string[];
  lastViewAt?: string;
  views: number;
  visitors: number;
  optins: number;
  conversion: number | null;
  prev: { views: number; visitors: number; optins: number; conversion: number | null };
  mobileShare: number | null;
  sources: { name: string; visitors: number }[];
  days: { date: string; views: number; visitors: number; optins: number }[];
  pages: TrafficPage[];
}
export interface TrafficOverview { from: string; to: string; prevFrom: string; prevTo: string; clients: TrafficOverviewClient[] }

export interface TrafficReport {
  source: 'code' | 'ga4';
  /** Set when GA4 couldn't be read; the rest of the report is then empty. */
  error?: string;
  ga4PropertyId?: string;
  from: string;
  to: string;
  views: number;
  visitors: number;
  optins: number;
  conversion: number | null;
  mobileShare: number | null;
  pages: TrafficPage[];
  sources: { name: string; visitors: number }[];
  days: { date: string; views: number; visitors: number; optins: number }[];
  info: PvInfo | null;
}
