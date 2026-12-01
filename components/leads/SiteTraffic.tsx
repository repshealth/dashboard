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
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setR(null);
    backend.getSiteTraffic(client.id, range === 'all' ? 'all' : daysAgo(Number(range) - 1), today()).then(setR).catch(() => setR(null));
    // Refetch when leads change, so a new opt-in shows in the conversion straight away.
  }, [client.id, range, leadCount, tick]);
  const modal = code && <SourceModal client={client} onClose={() => setCode(false)} onChanged={() => { setCode(false); setTick((n) => n + 1); }} />;
  useEffect(() => { setAll(false); setCode(false); }, [client.id]);

  if (!r) return null;
  // No tracking yet: the team sees how to add it; clients see nothing.
  if (!r.info && r.source !== 'ga4') {
    if (!admin) return null;
    return (
      <>
        <div className="st-tr-empty">
          <span><b>See page views and conversion here.</b> Connect {client.name}&apos;s Google Analytics (GA4), or add the REPS tracking code to their website, to see views and visitors on every page against their opt-ins.</span>
          <button type="button" className="btn" onClick={() => setCode(true)}>Set up website traffic</button>
        </div>
        {modal}
      </>
    );
  }
  if (r.error && !admin) return null;
  const pages = all ? r.pages : r.pages.slice(0, 6);

  return (
    <section className="st-tr" aria-label="Website traffic">
      <div className="st-tr-h">
        <div>
          <b>Website traffic</b>
          <span>
            {r.source === 'ga4' ? 'From Google Analytics (GA4)' : 'From the REPS tracking code'}
            {r.info?.hosts.length ? ` · ${r.info.hosts.join(', ')}` : ''}
            {r.info ? (r.source === 'ga4' ? ` · updated ${fmtWhen(r.info.lastViewAt)}` : ` · last view ${fmtWhen(r.info.lastViewAt)}`) : ''}
          </span>
        </div>
        <div className="st-tr-a">
          <div className="seg" role="tablist" aria-label="Date range">
            {([['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All time']] as [Range, string][]).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={range === k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>
            ))}
          </div>
          {admin && <button type="button" className="ob-link" onClick={() => setCode(true)}>Data source</button>}
        </div>
      </div>
      {r.error && <div className="form-msg err st-tr-err">GA4: {r.error} <button type="button" className="ob-link" onClick={() => setCode(true)}>Fix in Data source</button></div>}

      <div className="st-tr-k">
        <div><span>Page views</span><b>{int(r.views)}</b></div>
        <div title={r.source === 'ga4' ? 'Each person once in the date range (GA4 users)' : 'Each person is counted once per day'}><span>Unique visitors</span><b>{int(r.visitors)}</b></div>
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
      {modal}
    </section>
  );
}

/** REPS only: pick where the numbers come from, the REPS tracking code or the client's GA4. */
function SourceModal({ client, onClose, onChanged }: { client: Client; onClose: () => void; onChanged: () => void }) {
  const { toast } = useData();
  const [setup, setSetup] = useState<{ source: 'code' | 'ga4'; ga4PropertyId?: string; serviceEmail?: string } | null>(null);
  const [tab, setTab] = useState<'code' | 'ga4'>('code');
  const [base, setBase] = useState(typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : 'https://YOUR-DASHBOARD');
  const [keyText, setKeyText] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [prop, setProp] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    backend.getAppUrl().then((u) => { if (u) setBase(u); }).catch(() => {});
    backend.getTrafficSetup(client.id).then((x) => { setSetup(x); setTab(x.source); setProp(x.ga4PropertyId ?? ''); }).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the set-up.'));
  }, [client.id]);
  const snippet = siteTrackingSnippet(base, client.id);
  const act = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };

  return (
    <div className="modal-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal lg-modal st-src" role="dialog" aria-modal="true" aria-labelledby="st-src-t">
        <div id="st-src-t" className="m-t">Website traffic for {client.name}</div>
        <div className="st-src-opts" role="radiogroup" aria-label="Where the numbers come from">
          {([['code', 'REPS tracking code', 'Paste one code into their site. No Google set-up. Counts from the day it goes on.'], ['ga4', 'Google Analytics (GA4)', 'Use the GA4 they already have, including its history.']] as const).map(([k, t, d]) => (
            <button key={k} type="button" role="radio" aria-checked={tab === k} className={`st-src-opt${tab === k ? ' on' : ''}`} onClick={() => { setTab(k); setErr(''); }}>
              <b>{t}{setup?.source === k && <span className="fn-tag">In use</span>}</b><span>{d}</span>
            </button>
          ))}
        </div>

        {!setup ? <div className="loading">Loading…</div> : tab === 'code' ? (
          <>
            <p className="sub">Paste this into the <code>&lt;head&gt;</code> of every page on their site (or the shared header), just before <code>&lt;/head&gt;</code>, then publish. It counts every page view without cookies and without slowing the site down.</p>
            <textarea className="ob-input lg-details sp-mono" readOnly rows={5} value={snippet} onFocus={(e) => e.target.select()} />
            <p className="ap-hint">Opt-ins are counted from the leads the site&apos;s forms already send to the dashboard, matched to the page each form is on.</p>
            {err && <div className="form-msg err" role="alert">{err}</div>}
            <div className="cp-a">
              <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(snippet); toast('Tracking code copied.'); } catch { toast('Select the code and copy it.'); } }}>Copy code</button>
              {setup.source === 'ga4'
                ? <button type="button" className="btn gold" disabled={busy} onClick={() => act(async () => { await backend.setTrafficSource(client.id, { source: 'code' }); toast('Switched to the REPS tracking code.'); onChanged(); })}>Use the tracking code instead of GA4</button>
                : <button type="button" className="btn gold" onClick={onClose}>Done</button>}
            </div>
          </>
        ) : (
          <>
            <ol className="st-src-steps">
              <li>
                <b>Google service account</b> (once for all clients)
                {setup.serviceEmail && !replacing ? (
                  <div className="st-src-sa">
                    <code>{setup.serviceEmail}</code>
                    <button type="button" className="ob-link" onClick={async () => { try { await navigator.clipboard.writeText(setup.serviceEmail!); toast('Email copied.'); } catch { /* select it */ } }}>Copy</button>
                    <button type="button" className="ob-link" onClick={() => setReplacing(true)}>Replace key</button>
                  </div>
                ) : (
                  <>
                    <span className="ap-hint">In Google Cloud (console.cloud.google.com): create a project, turn on the <b>Google Analytics Data API</b>, create a <b>service account</b>, then under Keys add a <b>JSON</b> key. Open the downloaded file and paste everything in it here. It&apos;s kept on the server and never shown again.</span>
                    <textarea className="ob-input sp-mono" rows={4} placeholder={'{ "type": "service_account", ... }'} value={keyText} onChange={(e) => setKeyText(e.target.value)} aria-label="Service account JSON key" />
                    <div className="st-src-row">
                      <button type="button" className="btn" disabled={busy || !keyText.trim()} onClick={() => act(async () => { const x = await backend.saveGa4Key(keyText); setSetup({ ...setup, serviceEmail: x.serviceEmail }); setKeyText(''); setReplacing(false); toast('Service account saved.'); })}>Save key</button>
                      {replacing && <button type="button" className="ob-link" onClick={() => setReplacing(false)}>Cancel</button>}
                    </div>
                  </>
                )}
              </li>
              <li>
                <b>Give it access to {client.name}&apos;s GA4</b>
                <span className="ap-hint">In their GA4: Admin › Property access management › <b>+</b> › Add users. Add {setup.serviceEmail ? <code>{setup.serviceEmail}</code> : 'the service account email'} with the <b>Viewer</b> role (untick “Notify”).</span>
              </li>
              <li>
                <b>Their GA4 property ID</b>
                <span className="ap-hint">Admin › Property details. It&apos;s a number like 412345678, not the G- measurement ID.</span>
                <div className="st-src-row">
                  <input className="ob-input" inputMode="numeric" placeholder="e.g. 412345678" value={prop} onChange={(e) => setProp(e.target.value)} aria-label="GA4 property ID" />
                  <button type="button" className="btn gold" disabled={busy || !setup.serviceEmail || !prop.trim()} onClick={() => act(async () => { await backend.setTrafficSource(client.id, { source: 'ga4', propertyId: prop }); toast('GA4 connected.'); onChanged(); })}>{busy ? 'Checking…' : setup.source === 'ga4' ? 'Save' : 'Connect GA4'}</button>
                </div>
              </li>
            </ol>
            <p className="ap-hint">The dashboard checks it can read the property before switching. GA4 numbers run a few hours behind and don&apos;t count people who decline cookies. Opt-ins still come from the dashboard&apos;s own leads.</p>
            {err && <div className="form-msg err" role="alert">{err}</div>}
            <div className="cp-a"><button type="button" className="btn" onClick={onClose}>Close</button></div>
          </>
        )}
      </div>
    </div>
  );
}
