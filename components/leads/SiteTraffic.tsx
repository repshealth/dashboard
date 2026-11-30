'use client';

import { useEffect, useState } from 'react';
import { useData } from '../DataProvider';
import { backend } from '@/lib/backend';
import { fmtWhen } from '@/lib/format';
import { siteTrackingSnippet } from '@/lib/funnels/snippet';
import type { TrafficReport } from '@/lib/traffic/types';
import type { Client } from '@/lib/types';

type Range = '7' | '30' | '90' | 'all';
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const int = (n: number) => n.toLocaleString('en-GB');
const pct = (x: number | null) => (x == null || !isFinite(x) ? '–' : `${(x * 100).toFixed(1)}%`);

/**
 * Website traffic for the client's whole site, from the site tracking code: page views, unique
 * visitors, opt-ins and conversion, overall and page by page.
 */
export default function SiteTraffic({ client, leadCount }: { client: Client; leadCount: number }) {
  const { viewer } = useData();
  const admin = Boolean(viewer?.isAdmin);
  const [range, setRange] = useState<Range>('30');
  const [r, setR] = useState<TrafficReport | null>(null);
  const [all, setAll] = useState(false);
  const [code, setCode] = useState(false);

  useEffect(() => {
    setR(null);
    backend.getSiteTraffic(client.id, range === 'all' ? 'all' : daysAgo(Number(range) - 1), today()).then(setR).catch(() => setR(null));
    // Refetch when leads change, so a new opt-in shows in the conversion straight away.
  }, [client.id, range, leadCount]);
  useEffect(() => { setAll(false); setCode(false); }, [client.id]);

  if (!r) return null;
  // No tracking yet: the team sees how to add it; clients see nothing.
  if (!r.info) {
    if (!admin) return null;
    return (
      <>
        <div className="st-tr-empty">
          <span><b>See page views and conversion here.</b> Add the site tracking code to {client.name}&apos;s website to count views and visitors on every page against their opt-ins.</span>
          <button type="button" className="btn" onClick={() => setCode(true)}>Get the tracking code</button>
        </div>
        {code && <CodeModal client={client} onClose={() => setCode(false)} />}
      </>
    );
  }
  const pages = all ? r.pages : r.pages.slice(0, 6);

  return (
    <section className="st-tr" aria-label="Website traffic">
      <div className="st-tr-h">
        <div>
          <b>Website traffic</b>
          <span>{r.info.hosts.join(', ')} · last view {fmtWhen(r.info.lastViewAt)}</span>
        </div>
        <div className="st-tr-a">
          <div className="seg" role="tablist" aria-label="Date range">
            {([['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All time']] as [Range, string][]).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>
            ))}
          </div>
          {admin && <button type="button" className="ob-link" onClick={() => setCode(true)}>Tracking code</button>}
        </div>
      </div>

      <div className="st-tr-k">
        <div><span>Page views</span><b>{int(r.views)}</b></div>
        <div title="Each person is counted once per day"><span>Unique visitors</span><b>{int(r.visitors)}</b></div>
        <div><span>Opt-ins</span><b>{int(r.optins)}</b></div>
        <div><span>Conversion rate</span><b>{pct(r.conversion)}</b><em>opt-ins ÷ visitors</em></div>
        <div className="st-tr-src">
          <span>Top sources</span>
          <em>{r.sources.length ? r.sources.slice(0, 3).map((s) => `${s.name} ${s.visitors}`).join(' · ') : '–'}</em>
          {r.mobileShare != null && <em>{Math.round(r.mobileShare * 100)}% on a phone</em>}
        </div>
      </div>

      {r.pages.length > 0 && (
        <div className="ad-scroll">
          <table className="ad-table st-tr-t">
            <thead><tr><th>PAGE</th><th className="num">VIEWS</th><th className="num">VISITORS</th><th className="num">OPT-INS</th><th className="num">CONVERSION</th></tr></thead>
            <tbody>
              {pages.map((p) => (
                <tr key={p.page}>
                  <td><span className="st-tr-p" title={p.page}>{p.label}</span>{p.title && <span className="st-tr-pt">{p.title}</span>}</td>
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
      {r.pages.length > 6 && <button type="button" className="ob-link st-tr-more" onClick={() => setAll(!all)}>{all ? 'Show fewer pages' : `Show all ${r.pages.length} pages`}</button>}
      {code && <CodeModal client={client} onClose={() => setCode(false)} />}
    </section>
  );
}

function CodeModal({ client, onClose }: { client: Client; onClose: () => void }) {
  const { toast } = useData();
  const [base, setBase] = useState(typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : 'https://YOUR-DASHBOARD');
  useEffect(() => { backend.getAppUrl().then((u) => { if (u) setBase(u); }).catch(() => {}); }, []);
  const snippet = siteTrackingSnippet(base, client.id);
  return (
    <div className="modal-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal lg-modal" role="dialog" aria-modal="true" aria-labelledby="st-code-t">
        <div id="st-code-t" className="m-t">Site tracking code for {client.name}</div>
        <p className="sub">Paste this into the <code>&lt;head&gt;</code> of every page on their site (or the shared header, if the site has one), just before <code>&lt;/head&gt;</code>, then publish. It counts every page view without cookies and without slowing the site down.</p>
        <textarea className="ob-input lg-details sp-mono" readOnly rows={6} value={snippet} onFocus={(e) => e.target.select()} />
        <p className="ap-hint">Opt-ins are counted from the leads the site&apos;s forms already send to the dashboard, matched to the page each form is on. Views start counting from when the code goes live.</p>
        <div className="cp-a">
          <button type="button" className="btn" onClick={onClose}>Done</button>
          <button type="button" className="btn gold" onClick={async () => { try { await navigator.clipboard.writeText(snippet); toast('Tracking code copied.'); } catch { toast('Select the code and copy it.'); } }}>Copy code</button>
        </div>
      </div>
    </div>
  );
}
