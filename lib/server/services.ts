import type { DocStore } from '../backend/store';
import type { Services } from '../backend/core';
import type { MailerLiteSettings } from '../emails/types';
import { claudeJson } from './claude';
import { writeCopy } from './write-copy';
import { writeLaunchEmails, writePreRegCopy } from './write-launch';
import { amendWithClaude } from './amend';
import { amendEmailsWithClaude } from './amend-emails';
import { addSubscriber, saveEmailTemplate, scheduleLaunch } from './mailerlite';
import { appUrl, linkEmail, sendEmail, signInLink } from './auth';
import { cf, setting } from './env';
import { META_GRAPH } from '../meta/sync';
import { ga4Call } from './ga4';
import { fetchSiteFromGitHub } from '../site/github';
import { renderPage } from '../site/render/renderer.gen';
import { saveDesign, siteRepoFor } from './designs';
import { VOICE_SCHEMA, VOICE_SYSTEM, voiceFromRules, voicePrompt } from '../meetings/voice';
import type { VoiceProfile } from '../meetings/types';
import { TASKS_SCHEMA, TASKS_SYSTEM, tasksFromNotes, tasksPrompt, toAssignee } from '../tasks/extract';

/** Production services: Claude for writing, MailerLite for scheduling, Resend for sign-in emails. */
export function liveServices(store: DocStore, origin: string): Services {
  const ml = (clientId: string) => store.get<MailerLiteSettings>('mailerlite', clientId);
  return {
    newId: () => crypto.randomUUID(),
    claude: Boolean(setting('ANTHROPIC_API_KEY')),
    appUrl: setting('APP_URL') ? appUrl(origin) : undefined,
    writeSiteCopy: async (a) => {
      const r = await writeCopy(a);
      return { copy: r.copy, by: r.by };
    },
    writePreRegCopy,
    writeLaunchEmails,
    amendSite: amendWithClaude,
    amendEmails: amendEmailsWithClaude,
    async buildVoice(clientId, meetings, names, coach, brand, existing) {
      try {
        const out = await claudeJson<Pick<VoiceProfile, 'summary' | 'traits' | 'phrases' | 'avoid'>>(VOICE_SYSTEM, voicePrompt(meetings, coach, brand), VOICE_SCHEMA, 2500);
        if (out) return { ...out, clientId, meetingsUsed: meetings.length, updatedAt: new Date().toISOString(), by: 'claude' };
      } catch (e) {
        console.error('Voice profile with Claude failed, using rules:', e);
      }
      // A rules-only profile never replaces one from Claude or one the team edited.
      return existing && existing.by !== 'rules' ? null : voiceFromRules(clientId, meetings, names);
    },
    async findTasks(m, clientName, coach, names) {
      try {
        const out = await claudeJson<{ tasks: { title: string; detail: string; quote: string; who: string }[] }>(TASKS_SYSTEM, tasksPrompt(m, clientName, coach), TASKS_SCHEMA, 3000);
        if (out) return out.tasks.map((t) => ({ title: t.title, detail: t.detail, quote: t.quote, suggested: toAssignee(t.who) }));
      } catch (e) {
        console.error('Finding tasks with Claude failed, using the notes:', e);
      }
      return tasksFromNotes(m, names);
    },
    fetchSite: (repo, branch) => fetchSiteFromGitHub(repo, branch, setting('GITHUB_TOKEN') || undefined),
    renderPage: (spec, title) => {
      const base = appUrl(origin);
      return renderPage(spec, { title, formEndpoint: `${base}/api/forms`, origin: base });
    },
    saveDesign,
    siteRepoFor,
    publicUrl: appUrl(origin),
    async calendly(token, method, url, body) {
      const res = await fetch(url.startsWith('https://') ? url : `https://api.calendly.com${url}`, {
        method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 204) return {};
      const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const details = Array.isArray(out.details) ? (out.details as { message?: string }[]).map((d) => d.message).filter(Boolean).join(' ') : '';
        throw new Error(`${String(out.message || out.title || `Calendly returned ${res.status}`)}${details ? ` ${details}` : ''} (${res.status})`);
      }
      return out;
    },
    ga4: ga4Call,
    async metaGet(token, pathOrUrl) {
      const url = new URL(pathOrUrl.startsWith('https://') ? pathOrUrl : `${META_GRAPH}${pathOrUrl}`);
      if (url.hostname !== 'graph.facebook.com') throw new Error('Unexpected Meta address.');
      url.searchParams.delete('access_token');
      const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
      const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || out.error) {
        const e = (out.error ?? {}) as { message?: string; code?: number };
        throw new Error(`${e.message || `Meta returned ${res.status}`}${e.code ? ` (code ${e.code})` : ''}`);
      }
      return out;
    },
    async stripeGet(apiKey, path) {
      const res = await fetch(`https://api.stripe.com${path}`, { headers: { Authorization: `Bearer ${apiKey}`, 'Stripe-Version': '2024-06-20' } });
      const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(String((out.error as { message?: string } | undefined)?.message || `Stripe returned ${res.status}`));
      return out;
    },
    async storeHtml(clientId, sha, path, html) {
      const bucket = cf().UPLOADS;
      if (!bucket) throw new Error('File storage (R2) isn’t connected.');
      const key = `sites/${clientId}/${sha.slice(0, 12)}/${path}`;
      await bucket.put(key, new TextEncoder().encode(html).buffer as ArrayBuffer, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
      return `/api/files/${key}`;
    },
    scheduleLaunch: async (c, emails) => scheduleLaunch(await ml(c.clientId), c, emails),
    saveEmailTemplate: async (c, e, label) => saveEmailTemplate(await ml(c.clientId), c, e, label),
    addSubscriber: async (clientId, p) => addSubscriber(await ml(clientId), p),
    async sendInvite(u, clientName, what) {
      const link = await signInLink(store, origin, u.email, 7);
      const e = what === 'website'
        ? linkEmail(`Your ${clientName} website is ready to review`, 'The REPS team has your new website and pre-registration page ready. Open your dashboard to look through them, leave comments, and approve them when you are happy.', 'Open my dashboard', link)
        : linkEmail(`Your ${clientName} launch emails are ready to review`, 'Your 12 launch emails are ready. Open your dashboard to read them, leave comments on any line, and approve them when you are happy.', 'Review my emails', link);
      await sendEmail(u.email, what === 'website' ? 'Your website is ready to review' : 'Your launch emails are ready to review', e.html, e.text);
    },
  };
}
