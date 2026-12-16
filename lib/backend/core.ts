import type { Client, DesignFile, FormSubmission, Lead, LeadEvent, Site, SiteComment, SitePage, SiteSource, SiteVersion, SourceId, Viewer } from '../types';
import { absoluteAssets, pageName, type FetchedSite } from '../site/github';
import { STAGE_NAME } from '../constants';
import type { SiteCopy } from '../site/copy';
import { buildSpec, slugify } from '../site/compose';
import { emptyAnswers, emptyLaunch, launchOf, withLaunch, type LaunchDoc, type OnboardingAnswers } from '../site/onboarding';
import { buildPreReg, isPreReg, type AnySpec, type PreRegCopy, type PreRegSpec } from '../site/prereg';
import { LOOKS, type SiteDesign, type SiteSpec } from '../site/spec';
import { makeAmendedVersion, type AmendFn } from '../site/make-amend';
import { carryOpenComments, latestPublished } from '../site/versions';
import { buildCampaign } from '../emails/copy';
import { applyRepsEdits, cleanEditedWording, makeAmendedEmails, makeEditedEmails, type EmailAmendFn } from '../emails/amend';
import { campaignTitle, clientOfKey, isFlow, latestEmailVersion, pendingEmailVersion, type EmailCampaign, type EmailComment, type LaunchEmail, type MailerLiteSettings, type MailerLiteState } from '../emails/types';
import { meetingKey, parseMeetingText } from '../meetings/parse';
import { matchClient } from '../meetings/match';
import { voiceForPrompt, type Meeting, type VoiceProfile } from '../meetings/types';
import type { DocMeta, DocStore } from './store';
import { cleanDay, cleanFiles } from '../tasks/types';
import { funnelStats, signedUpAt } from '../funnels/stats';
import type { Funnel, FunnelHit, FunnelInput, FunnelCheck } from '../funnels/types';
import { adsReport } from '../ads/stats';
import { trafficReport } from '../traffic/stats';
import type { PvDay, PvInfo, PvSite, TrafficOverview, TrafficOverviewClient, TrafficReport, TrafficSource } from '../traffic/types';
import { cleanPropertyId, ga4Requests, parseGa4Key, readGa4, type Ga4Call, type Ga4Key } from '../traffic/ga4';
import { shortHash } from '../ads/hash';
import { AD_STATUS, type AdCampaign, type AdRow, type AdRowInput, type MetaAdLink, type MetaAdsAccount, type MetaConnectionPublic, type MetaOverview, type MetaOverviewClient } from '../ads/types';
import { metaAdAccounts, metaCampaigns, metaInsights, metaWhoAmI, type MetaAdAccountInfo, type MetaGet } from '../meta/sync';

/** Stored server side only: the token never goes to the browser. */
interface MetaConnStored { id: string; label: string; token: string; name: string; userId: string; connectedAt: string; refreshedAt: string; accounts: MetaAdAccountInfo[]; error?: string }
import type { Assignee, FoundTask, Task } from '../tasks/types';
import type { Backend, LoginInfo, Submission } from './types';
import type { StripePublic, StripeSettings } from '../stripe/types';
import { importStripeHistory, type StripeCtx } from '../stripe/apply';
import { importCalendlyBookings, type CalendlyCtx } from '../calendly/apply';
import type { CalendlyPublic, CalendlySettings } from '../calendly/types';
import { hashPassword, passwordProblem, verifyPassword } from './password';
import { SITE_REPOS, STARTER_CLIENTS, STARTER_FLOWS } from '../starter';

/* Records ------------------------------------------------------------------------ */

/** A client as stored. Only the public fields (Client) ever go to the browser. */
export interface ClientRec extends Client {
  contactName?: string;
  contactEmail?: string;
  /** Other addresses the client joins calls from, learnt when calls are assigned. */
  meetingEmails: string[];
  /** User ids with a login to this client account. */
  members: string[];
  createdAt?: string;
}

export interface UserRec {
  id: string;
  email: string;
  name: string;
  isAdmin?: boolean;
  createdAt: string;
  /** Salted PBKDF2 hash (lib/backend/password.ts). Never sent to the browser. */
  passwordHash?: string;
  lastSignIn?: string;
}

export type ViewerRec = Viewer & { id: string };

/** Index fields for each kind of document. */
export const meta = {
  client: (c: ClientRec): DocMeta => ({ key: c.slug, sort: c.name }),
  lead: (l: Lead): DocMeta => ({ clientId: l.clientId, key: `${l.clientId}|${l.email.toLowerCase()}`, sort: l.firstSeen }),
  site: (s: Site): DocMeta => ({ clientId: s.clientId }),
  campaign: (c: EmailCampaign): DocMeta => ({ clientId: c.clientId }),
  submission: (s: Submission): DocMeta => ({ clientId: s.clientId, sort: s.submittedAt }),
  meeting: (m: Meeting): DocMeta => ({ clientId: m.clientId, key: meetingKey(m.title, m.startedAt), sort: m.startedAt }),
  voice: (v: VoiceProfile): DocMeta => ({ clientId: v.clientId }),
  user: (u: UserRec): DocMeta => ({ key: u.email.toLowerCase(), sort: u.createdAt }),
  task: (t: Task): DocMeta => ({ clientId: t.clientId || null, sort: t.createdAt }),
  funnel: (f: Funnel): DocMeta => ({ clientId: f.clientId, sort: f.createdAt }),
  adcampaign: (c: AdCampaign): DocMeta => ({ clientId: c.clientId, sort: c.createdAt }),
};

/** The things that differ between example mode and production: Claude, MailerLite, emails. */
export interface Services {
  newId(): string;
  /** Example mode adds a short pause so loading states are visible. */
  pause?(ms: number): Promise<void>;
  /** Whether Claude is connected (needed to rewrite emails in a client's voice). */
  claude: boolean;
  /** The dashboard's public address (APP_URL), when it's set. Used in login details sent to clients. */
  appUrl?: string;
  writeSiteCopy(a: OnboardingAnswers): Promise<{ copy: SiteCopy; by: 'claude' | 'template' }>;
  writePreRegCopy(a: OnboardingAnswers): Promise<{ copy: PreRegCopy; by: 'claude' | 'template' }>;
  writeLaunchEmails(a: OnboardingAnswers, voice: string): Promise<{ emails: LaunchEmail[]; by: 'claude' | 'template' }>;
  amendSite: AmendFn;
  amendEmails(voice: string): EmailAmendFn;
  /** A voice profile from a client's calls. Returns null when it can't do better than an existing one. */
  buildVoice(clientId: string, meetings: Meeting[], names: string[], coach: string, brand: string, existing: VoiceProfile | null): Promise<VoiceProfile | null>;
  scheduleLaunch(c: EmailCampaign, emails: LaunchEmail[]): Promise<MailerLiteState>;
  /** Save one email as a template in the client's MailerLite. */
  saveEmailTemplate?(c: EmailCampaign, e: LaunchEmail, label: string): Promise<{ templateId: string; name: string }>;
  /** Adds a pre-registered person to the client's pre-reg group in MailerLite. */
  addSubscriber(clientId: string, p: { email: string; name?: string; phone?: string }): Promise<boolean>;
  /** The actions agreed on a call, with who each looks like it's for. */
  findTasks(m: Meeting, clientName: string, coach: string, clientNames: string[]): Promise<FoundTask[]>;
  /** Reads the site's HTML pages from GitHub at the latest commit on a branch. */
  fetchSite(repo: string, branch: string): Promise<FetchedSite>;
  /** Stores one page's HTML and returns the address it can be loaded from. */
  storeHtml(clientId: string, sha: string, path: string, html: string): Promise<string>;
  /** A generated page as one standalone HTML file. */
  renderPage(spec: AnySpec, title: string): string;
  /**
   * Saves a generated page for the team to review in Claude: a stored copy to download and,
   * when it's set up, a commit to the designs repo the "CRM - Website Designs" Project syncs from.
   */
  saveDesign(clientId: string, file: string, html: string): Promise<{ url: string; repoUrl?: string; note: string }>;
  /** The GitHub repo a client's finished site is committed to, e.g. repshealth/strong-with-dani-site. */
  siteRepoFor(slug: string): string | null;
  /** GET from the Stripe API with a client's restricted key. */
  stripeGet?(apiKey: string, path: string): Promise<Record<string, unknown>>;
  /** Calls the Calendly API with a client's token. Throws with Calendly's own message. */
  calendly?(token: string, method: string, url: string, body?: unknown): Promise<Record<string, unknown>>;
  /** GET from Meta's Graph API with a token (a path or a full paging URL). */
  metaGet?: MetaGet;
  /** Google Analytics Data API calls with a service account. */
  ga4?: Ga4Call;
  /** The dashboard's public address, for webhook links (APP_URL, or the address in use). */
  publicUrl?: string;
  /** Emails a client a sign-in link, e.g. when their website or emails are ready. */
  sendInvite(u: UserRec, clientName: string, what: 'website' | 'emails'): Promise<void>;
}

export class AccessError extends Error {
  constructor(message: string, public status = 403) { super(message); }
}

/* Access ---------------------------------------------------------------------------- */

/** What a client may see of their website: nothing while it's a draft, and never versions waiting for REPS. */
export function siteForClient(full: Site): Site {
  const { designs: _d, specs: _s, ...s } = full; // eslint-disable-line @typescript-eslint/no-unused-vars
  if (s.status === 'draft') return { ...s, versions: [] };
  return { ...s, versions: s.versions.filter((v) => (v.state ?? 'published') === 'published') };
}
export function campaignForClient(c: EmailCampaign): EmailCampaign {
  const { mailerlite, ...rest } = c;
  const safe = { ...rest, mailerlite: { state: mailerlite.state, note: '' } } as EmailCampaign;
  if (c.status === 'draft') return { ...safe, versions: [] };
  return { ...safe, versions: c.versions.filter((v) => v.state === 'published') };
}
const publicClient = (c: ClientRec): Client => ({ id: c.id, slug: c.slug, name: c.name, growthNote: c.growthNote, revenueNote: c.revenueNote });

/* Shared steps used by the backend and by public endpoints ----------------------------- */

/** Adds or updates a user by email. */
export async function ensureUser(store: DocStore, services: Services, email: string, name: string): Promise<UserRec> {
  const e = email.trim().toLowerCase();
  const found = await store.byKey<UserRec>('user', e);
  if (found) return found.doc;
  const u: UserRec = { id: services.newId(), email: e, name: name || e, createdAt: new Date().toISOString() };
  await store.put('user', u.id, u, meta.user(u));
  return u;
}

/**
 * Checks an email and password against the stored logins. Returns the user, or null for a wrong
 * email or password (the same either way, so it doesn't reveal who has a login).
 */
export async function checkLogin(store: DocStore, email: string, password: string): Promise<UserRec | null> {
  const found = await store.byKey<UserRec>('user', email.trim().toLowerCase());
  const ok = await verifyPassword(password, found?.doc.passwordHash ?? 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$x');
  if (!found || !ok) return null;
  await store.mutate<UserRec>('user', found.id, (u) => { u.lastSignIn = new Date().toISOString(); }, meta.user);
  return found.doc;
}

const SOURCE_FORM: Record<string, string> = { quiz: 'Quiz', magnet: 'Lead magnet', survey: 'Survey', ads: 'Ad form', news: 'Newsletter', prereg: 'Pre-registration', stripe: 'Stripe checkout', calendly: 'Calendly booking', acuity: 'Acuity booking' };

/**
 * The lead forms on a site's pages, by the name each one sends with its leads: a `form: '…'`
 * in the page's script (sites made in Claude), a data-form attribute (the dashboard's own
 * designs) or a hidden input named form.
 */
export function formsInPages(files: { path: string; html: string }[]) {
  const found = new Map<string, string>();
  const add = (name: string, page: string) => {
    const n = name.replace(/\s+/g, ' ').trim();
    if (n.length >= 3 && n.length <= 60 && !found.has(n.toLowerCase())) found.set(n.toLowerCase(), JSON.stringify({ name: n, page }));
  };
  for (const f of files) {
    const page = '/' + f.path.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '');
    // Only look at scripts that post somewhere, so an unrelated "form:" in other code is ignored.
    for (const m of f.html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (!/fetch\(|XMLHttpRequest|sendBeacon/.test(m[1])) continue;
      for (const x of m[1].matchAll(/\bform\s*:\s*(['"])([^'"\n]{3,60})\1/g)) add(x[2], page);
    }
    for (const x of f.html.matchAll(/\bdata-form=(['"])([^'"]{3,60})\1/g)) add(x[2], page);
    for (const x of f.html.matchAll(/<input[^>]*name=(['"])form\1[^>]*value=(['"])([^'"]{3,60})\2/gi)) add(x[3], page);
  }
  return [...found.values()].map((v) => JSON.parse(v) as { name: string; page: string });
}

const stripePublic = (clientId: string, s: StripeSettings | null): StripePublic | null => (s ? {
  clientId, connected: Boolean(s.signingSecret), hasKey: Boolean(s.apiKey), connectedAt: s.connectedAt, lastEventAt: s.lastEventAt, lastNote: s.lastNote,
} : null);

const calendlyPublic = (clientId: string, s: CalendlySettings | null): CalendlyPublic | null => (s ? {
  clientId, connected: Boolean(s.token), webhook: Boolean(s.webhookUri), userName: s.userName, userEmail: s.userEmail,
  eventTypes: s.eventTypes, only: s.only, connectedAt: s.connectedAt, lastEventAt: s.lastEventAt, lastNote: s.lastNote,
} : null);

/** What the Calendly code needs to read and update a client's leads. */
export function calendlyCtx(store: DocStore, services: Services, clientId: string, s: CalendlySettings): CalendlyCtx {
  return {
    store, clientId, settings: s, newId: () => services.newId(), meta,
    api: services.calendly ? (method, url, body) => services.calendly!(s.token, method, url, body) : undefined,
  };
}

/** What the Stripe code needs to read and update a client's leads. */
export function stripeCtx(store: DocStore, services: Services, clientId: string, s: StripeSettings | null): StripeCtx {
  const key = s?.apiKey;
  return {
    store, clientId, newId: () => services.newId(), meta,
    get: key && services.stripeGet ? (path: string) => services.stripeGet!(key, path) : undefined,
  };
}

/** A lead from a website or pre-registration form. A returning email adds to the timeline instead. */
export async function captureLead(store: DocStore, services: Services, input: {
  slug: string; email: string; name?: string; phone?: string; source: SourceId; form?: string; page?: string; utm?: string;
  answers?: [string, string][];
}) {
  const client = await store.byKey<ClientRec>('client', input.slug);
  if (!client) throw new AccessError('Unknown client.', 404);
  const clientId = client.id;
  const email = input.email.toLowerCase();
  const label = input.form ? `Submitted ${input.form}` : input.page ? `Submitted a form on ${input.page}` : 'Submitted a website form';
  const event = (l: string, source = 'Website'): LeadEvent => ({ id: services.newId(), label: l, source, at: new Date().toISOString() });
  const titles: Record<string, string> = { quiz: 'QUIZ ANSWERS', magnet: 'LEAD MAGNET', survey: 'SURVEY ANSWERS', ads: 'FORM ANSWERS', news: 'SIGNUP', prereg: 'PRE-REGISTRATION' };

  // Answers are kept per form, so a quiz and a calculator from the same person stay apart.
  const formName = (input.form || '').trim() || SOURCE_FORM[input.source] || 'Website form';
  const sub: FormSubmission | null = input.answers?.length || input.form
    ? { form: formName, source: input.source, page: input.page || undefined, at: new Date().toISOString(), answers: input.answers ?? [] }
    : null;

  const existing = await store.byKey<Lead>('lead', `${clientId}|${email}`);
  let lead: Lead;
  if (existing) {
    lead = (await store.mutate<Lead>('lead', existing.id, (l) => {
      l.events.unshift(event(label));
      if (input.answers?.length) l.answers = input.answers;
      if (sub) l.submissions = [sub, ...(l.submissions ?? []).filter((x) => x.form !== sub.form)];
      if (!l.phone && input.phone) l.phone = input.phone;
      if (!l.form && input.form) l.form = input.form;
    }, meta.lead))!;
  } else {
    lead = {
      id: services.newId(), clientId, name: input.name || email, email, phone: input.phone || undefined, source: input.source,
      form: input.form || undefined,
      stage: 'new', page: input.page || undefined, utm: input.utm || undefined, firstSeen: new Date().toISOString(), value: 0,
      detail: input.answers?.[0] ? `${input.answers[0][0]}: ${input.answers[0][1]}` : input.form || undefined,
      answersTitle: titles[input.source], answers: input.answers ?? [], submissions: sub ? [sub] : [], events: [event(label)],
    };
    await store.put('lead', lead.id, lead, meta.lead(lead));
  }
  // Pre-registrations join the pre-reg group in MailerLite, which the pre-reg launch emails go to.
  if (input.source === 'prereg' && (await services.addSubscriber(clientId, { email, name: input.name, phone: input.phone }))) {
    await store.mutate<Lead>('lead', lead.id, (l) => {
      l.mailerlite = 'Pre-reg group';
      if (l.stage === 'new') l.stage = 'nurture';
      l.events.unshift(event('Added to the pre-registration emails', 'MailerLite'));
    }, meta.lead);
  }
  return lead.id;
}

/** Rebuilds a client's voice profile from their calls. */
export async function refreshVoiceFor(store: DocStore, services: Services, clientId: string) {
  const [meetings, client, subs, existing] = await Promise.all([
    store.list<Meeting>('meeting', { clientId, limit: 12 }),
    store.get<ClientRec>('client', clientId),
    store.list<Submission>('submission', { clientId, limit: 1 }),
    store.get<VoiceProfile>('voice', clientId),
  ]);
  const withWords = meetings.filter((m) => m.transcript.length);
  if (!withWords.length) return existing;
  const a = subs[0]?.answers;
  const coach = a?.business.coachName || client?.contactName || client?.name || 'the coach';
  const names = [coach, a?.contact.name, client?.contactName].filter(Boolean) as string[];
  const v = await services.buildVoice(clientId, withWords, names, coach, client?.name ?? '', existing);
  if (!v) return existing;
  await store.put('voice', clientId, v, meta.voice(v));
  return v;
}

/** Pulls suggested tasks from a client's call into the agency review queue (once per call). */
export async function tasksFromMeeting(store: DocStore, services: Services, meetingId: string, force = false) {
  const m = await store.get<Meeting>('meeting', meetingId);
  if (!m?.clientId || (m.tasksFound && !force)) return 0;
  const [client, subs] = await Promise.all([store.get<ClientRec>('client', m.clientId), store.list<Submission>('submission', { clientId: m.clientId, limit: 1 })]);
  const a = subs[0]?.answers;
  const coach = a?.business.coachName || client?.contactName || client?.name || 'the client';
  const names = [coach, a?.contact.name, client?.contactName].filter(Boolean) as string[];
  const found = await services.findTasks(m, client?.name ?? '', coach, names);
  const existing = force ? (await store.list<Task>('task', { clientId: m.clientId })).filter((t) => t.meetingId === m.id) : [];
  const seen = new Set(existing.map((t) => t.title.toLowerCase()));
  let n = 0;
  for (const f of found) {
    if (!f.title.trim() || seen.has(f.title.toLowerCase())) continue;
    const t: Task = {
      id: services.newId(), clientId: m.clientId, title: f.title.trim(), detail: f.detail || undefined, quote: f.quote || undefined,
      meetingId: m.id, meetingTitle: m.title, meetingAt: m.startedAt, status: 'suggested', assignee: null, suggested: f.suggested,
      createdAt: new Date().toISOString(), source: 'meeting',
    };
    await store.put('task', t.id, t, meta.task(t));
    n++;
  }
  await store.mutate<Meeting>('meeting', m.id, (x) => { x.tasksFound = true; }, meta.meeting);
  return n;
}

/**
 * Pulls the latest version of a client's site from their GitHub repo. A new commit becomes
 * a new version: waiting in Approvals, or straight to the client if the team chose that.
 */
/** "Strong With Dani - Website Page" */
export const designName = (client: string, key: DesignFile['key']) =>
  `${client.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()} - ${key === 'home' ? 'Website Page' : 'Pre-registration Page'}`;

/** True when a site's pages are drawn by the dashboard (older clients), not committed from Claude. */
export const isTemplateSite = (s: Site) => s.versions.some((v) => v.pages.some((p) => p.kind === 'template'));

/**
 * Saves generated pages as HTML for the team to review in Claude, and remembers what they were
 * made from. Nothing appears in the client's Website section until the final design is
 * committed to their site repo.
 */
export async function saveDesigns(store: DocStore, services: Services, clientId: string, clientName: string, specs: { home?: SiteSpec; prereg?: PreRegSpec }, note: string) {
  const saved: DesignFile[] = [];
  for (const key of ['home', 'prereg'] as const) {
    const spec = specs[key];
    if (!spec) continue;
    const name = designName(clientName, key);
    const html = services.renderPage(spec, key === 'home' ? clientName : `Pre-registration | ${clientName}`);
    const r = await services.saveDesign(clientId, `${name}.html`, html);
    saved.push({ key, name, file: `${name}.html`, url: r.url, repoUrl: r.repoUrl, design: isPreReg(spec) ? undefined : spec.design, savedAt: new Date().toISOString(), note: [note, r.note].filter(Boolean).join(' ') });
  }
  await store.mutate<Site>('site', clientId, (x) => {
    x.specs = { ...(x.specs ?? {}), ...specs };
    x.designs = [...saved, ...(x.designs ?? []).filter((d) => !saved.some((n) => n.key === d.key))]
      .sort((a, b) => (a.key === b.key ? 0 : a.key === 'home' ? -1 : 1));
  }, meta.site);
  return saved;
}

export async function syncSiteFromGitHub(store: DocStore, services: Services, clientId: string) {
  const s = await store.get<Site>('site', clientId);
  const src = s?.github;
  if (!s || !src?.repo) throw new AccessError('Connect a GitHub repo for this website first.', 400);
  let fetched: FetchedSite;
  try {
    fetched = await services.fetchSite(src.repo, src.branch || 'main');
  } catch (e) {
    const note = e instanceof Error ? e.message : String(e);
    await store.mutate<Site>('site', clientId, (x) => { if (x.github) Object.assign(x.github, { lastSync: new Date().toISOString(), lastNote: note }); }, meta.site);
    throw new AccessError(note, 502);
  }
  if (fetched.sha === src.lastSha) {
    await store.mutate<Site>('site', clientId, (x) => { if (x.github) Object.assign(x.github, { lastSync: new Date().toISOString(), lastNote: 'Up to date' }); }, meta.site);
    return { added: false, note: 'Already up to date.' };
  }
  const pages: SitePage[] = [];
  for (const f of fetched.files) {
    const htmlUrl = await services.storeHtml(clientId, fetched.sha, f.path, absoluteAssets(f.html, src.repo, fetched.sha, f.path));
    const name = pageName(f.path, f.html);
    pages.push({ id: services.newId(), key: f.path, name, path: ` · ${name}`, kind: 'html', htmlUrl });
  }
  let added: SiteVersion | null = null;
  await store.mutate<Site>('site', clientId, (x) => {
    const n = `v${x.versions.filter((v) => v.state !== 'rejected').length + 1}`;
    const base = x.versions.find((v) => (v.state ?? 'published') === 'published');
    // The first commit is the design the team signed off in Claude: show it straight away.
    // It stays REPS-only while the site is a draft.
    const auto = Boolean(x.github?.autoPublish) || !base;
    added = {
      id: services.newId(), version: n, label: `${n} · ${fetched.message || 'Updated in Claude'}`.slice(0, 120),
      sentNote: auto ? 'Updated in Claude just now' : 'Updated in Claude, waiting for REPS approval',
      pages, comments: [], state: auto ? 'published' : 'pending', basedOn: base?.id, createdAt: new Date().toISOString(),
      summary: fetched.message || 'Website updated in Claude.', changes: [], unresolved: [],
      commit: { sha: fetched.sha, message: fetched.message, url: fetched.url },
    };
    // Only the newest update waits for approval.
    x.versions.forEach((v) => { if (v.state === 'pending' && v.commit) v.state = 'rejected'; });
    // Published straight away: the client's open comments move onto it rather than disappearing.
    if (auto && base) carryOpenComments(base, added as SiteVersion);
    x.versions.unshift(added);
    if (auto && x.status !== 'draft') { x.status = 'review'; x.statusNote = `${n} sent for review just now`; }
    if (!base && x.status === 'draft') x.statusNote = 'Committed from Claude. Check it over, then send it to the client.';
    if (x.github) Object.assign(x.github, { lastSha: fetched.sha, lastSync: new Date().toISOString(), lastNote: `Added ${n}` });
    x.forms = formsInPages(fetched.files);
  }, meta.site);
  return { added: true, note: `${(added as SiteVersion | null)?.version ?? 'A new version'} added from GitHub.` };
}

/** "Latest from GitHub: <commit message>" on a starting client's website. */
export const starterNote = (store: DocStore, clientId: string) => store.mutate<Site>('site', clientId, (x) => {
  const v = x.versions[0];
  if (v?.commit) { x.statusNote = `Latest from GitHub: ${v.commit.message}`; v.sentNote = 'From the latest commit on GitHub'; }
}, meta.site);

/**
 * Adds the starting clients (lib/starter.ts) to an empty database, connects each website to its
 * GitHub repo and pulls the latest commit. Each one is added once: a marker stops it being added again.
 */
export async function seedStarter(store: DocStore, services: Services) {
  for (const c of STARTER_CLIENTS) {
    // Each starting client is added once, so ones added to the list later still arrive.
    const mark = `starter:${c.slug}`;
    if (await store.get('setting', mark)) continue;
    await store.put('setting', mark, { at: new Date().toISOString() }, {});
    if (await store.byKey('client', c.slug)) continue;
    const client: ClientRec = {
      id: c.id, slug: c.slug, name: c.name, growthNote: 'Site not live yet', revenueNote: 'No sales yet',
      contactName: c.contactName, meetingEmails: [], members: [], createdAt: new Date().toISOString(),
    };
    await store.put('client', client.id, client, meta.client(client));
    const site: Site = {
      clientId: c.id, status: 'review', statusNote: c.repo ? 'Latest version from GitHub' : 'Leads only. This site is hosted outside the dashboard.', contact: c.contactName, domain: c.name, versions: [],
      github: c.repo ? { repo: c.repo, branch: c.branch || 'main', autoPublish: false } : undefined,
    };
    await store.put('site', c.id, site, meta.site(site));
    if (c.repo) {
      await syncSiteFromGitHub(store, services, c.id).catch((e) => console.error('Starter sync failed', c.repo, e));
      await starterNote(store, c.id);
    }
  }
  await seedFlows(store, services);
  await linkSiteRepos(store, services);
  await recoverStrandedComments(store);
}

/**
 * One-off: open comments left on an older version (because a newer one arrived) move onto the
 * version the client now sees, so they show in Approvals.
 */
export async function recoverStrandedComments(store: DocStore) {
  const mark = 'recover-comments:2026-11-02';
  if (await store.get('setting', mark)) return;
  for (const s of await store.list<Site>('site')) {
    const latest = latestPublished(s);
    if (!latest) continue;
    const older = s.versions.filter((v) => v.id !== latest.id && (v.state ?? 'published') === 'published' && v.comments.some((c) => !c.resolved));
    if (!older.length) continue;
    await store.mutate<Site>('site', s.clientId, (x) => {
      const top = latestPublished(x)!;
      for (const v of x.versions) if (v.id !== top.id && (v.state ?? 'published') === 'published') carryOpenComments(v, top);
    }, meta.site);
  }
  await store.put('setting', mark, { at: new Date().toISOString() }, {});
}

/** Connects clients' websites to the repos listed in SITE_REPOS (once each) and pulls the latest commit. */
export async function linkSiteRepos(store: DocStore, services: Services) {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let clients: ClientRec[] | null = null;
  for (const r of SITE_REPOS) {
    const mark = `site-repo:${norm(r.name)}:${r.repo}`;
    if (await store.get('setting', mark)) continue;
    clients ??= await store.list<ClientRec>('client');
    const c = clients.find((x) => norm(x.name) === norm(r.name));
    if (!c) continue; // Not signed up yet: try again next time.
    const s = await store.get<Site>('site', c.id);
    if (!s) continue;
    await store.put('setting', mark, { at: new Date().toISOString() }, {});
    if (s.github?.repo !== r.repo) {
      await store.mutate<Site>('site', c.id, (x) => { x.github = { repo: r.repo, branch: r.branch, autoPublish: x.github?.autoPublish ?? false }; }, meta.site);
    }
    await syncSiteFromGitHub(store, services, c.id).catch((e) => console.error('Site repo link failed', r.repo, e));
  }
  for (const r of SITE_REPOS) {
    if (!r.publish) continue;
    const mark = `site-publish:${norm(r.name)}:${r.publish}`;
    if (await store.get('setting', mark)) continue;
    clients ??= await store.list<ClientRec>('client');
    const c = clients.find((x) => norm(x.name) === norm(r.name));
    if (!c || (await store.get<Site>('site', c.id))?.github?.repo !== r.repo) continue;
    try {
      await syncSiteFromGitHub(store, services, c.id);
    } catch (e) {
      console.error('Publish sync failed, will try again', r.repo, e);
      continue; // e.g. GitHub limiting checks: try again next time
    }
    await publishPendingCommit(store, c.id);
    await store.put('setting', mark, { at: new Date().toISOString() }, {});
  }
}

/** Makes the newest version from GitHub waiting in Approvals the one shown in the Website section. */
export async function publishPendingCommit(store: DocStore, clientId: string) {
  await store.mutate<Site>('site', clientId, (x) => {
    const ver = x.versions.find((v) => v.state === 'pending' && v.commit);
    if (!ver) return;
    ver.state = 'published';
    ver.sentNote = 'Latest from GitHub, added by the REPS team';
    x.versions.filter((y) => y.id === ver.basedOn).forEach((b) => b.comments.forEach((cm) => { if (!cm.resolved) Object.assign(cm, { resolved: true, outcome: 'done', closedAt: new Date().toISOString() }); }));
    x.versions = [ver, ...x.versions.filter((y) => y.id !== ver.id)];
    if (x.status !== 'draft') { x.status = 'review'; x.statusNote = `${ver.version} ready to review: your changes have been made`; }
  }, meta.site);
}

/** Adds the starting follow-up flows, once each, to clients that exist. */
export async function seedFlows(store: DocStore, services: Pick<Services, 'newId'>) {
  for (const f of STARTER_FLOWS) {
    const key = `${f.clientId}~${f.flowId}`;
    const mark = `starter-flow:${key}`;
    if (await store.get('setting', mark)) continue;
    if (!(await store.get('client', f.clientId))) continue;
    await store.put('setting', mark, { at: new Date().toISOString() }, {});
    if (await store.get('campaign', key)) continue;
    const c = f.make(f.clientId, services.newId());
    await store.put('campaign', key, c, meta.campaign(c));
  }
  // One-off: open a flow for the client's comments again.
  for (const f of STARTER_FLOWS) {
    if (!f.reopen) continue;
    const key = `${f.clientId}~${f.flowId}`;
    const mark = `starter-flow-reopen:${key}:${f.reopen}`;
    if (await store.get('setting', mark)) continue;
    const c = await store.get<EmailCampaign>('campaign', key);
    if (!c) continue;
    const ver = pendingEmailVersion(c);
    if (ver) {
      ver.state = 'published';
      c.versions.filter((x) => x.id === ver.basedOn).forEach((b) => b.comments.forEach((x) => (x.resolved = true)));
      c.versions = [ver, ...c.versions.filter((x) => x.id !== ver.id)];
    }
    c.status = 'review';
    c.statusNote = ver ? `${ver.version} ready to review: your changes have been made` : 'Ready for your comments';
    await store.put('campaign', key, c, meta.campaign(c));
    await store.put('setting', mark, { at: new Date().toISOString() }, {});
  }
}

/** One Google Meet notes doc or transcript. Notes and transcript of the same call merge into one meeting. */
export async function ingestMeetingDoc(store: DocStore, services: Services, d: {
  docId?: string; title: string; text: string; url?: string; attendees?: string[]; startedAt?: string | null; endedAt?: string | null;
  source: 'gemini' | 'pasted'; clientId?: string | null; ownDomains?: string[];
}) {
  if (d.docId) {
    const seen = await store.get<{ meetingId: string }>('meetingdoc', d.docId);
    if (seen) return { id: seen.meetingId, clientId: (await store.get<Meeting>('meeting', seen.meetingId))?.clientId ?? null, duplicate: true };
  }
  const p = parseMeetingText(d.text, d.title);
  const startedAt = d.startedAt || p.startedAt || new Date().toISOString();
  const title = p.title || d.title;
  const attendees = (d.attendees ?? []).map((e) => e.toLowerCase());
  const duration = d.startedAt && d.endedAt ? Math.round((Date.parse(d.endedAt) - Date.parse(d.startedAt)) / 6e4) : p.durationMins;
  let clientId = d.clientId;
  if (clientId === undefined) {
    const clients = await store.list<ClientRec>('client');
    clientId = matchClient(
      clients.map((c) => ({ id: c.id, name: c.name, slug: c.slug, emails: [c.contactEmail ?? '', ...c.meetingEmails].filter(Boolean) })),
      { title, attendees }, d.ownDomains ?? [],
    );
  }

  const same = await store.byKey<Meeting>('meeting', meetingKey(title, startedAt));
  let m: Meeting;
  if (same) {
    m = (await store.mutate<Meeting>('meeting', same.id, (x) => {
      x.summary ||= p.summary;
      if (!x.details.length) x.details = p.details;
      if (!x.nextSteps.length) x.nextSteps = p.nextSteps;
      if (p.transcript.length > x.transcript.length) x.transcript = p.transcript;
      x.attendees = [...new Set([...x.attendees, ...attendees])];
      x.durationMins ??= duration;
      x.clientId ??= clientId ?? null;
      x.docUrl ??= d.url;
    }, meta.meeting))!;
  } else {
    m = {
      id: services.newId(), clientId: clientId ?? null, title, startedAt, durationMins: duration, attendees, docUrl: d.url,
      summary: p.summary, details: p.details, nextSteps: p.nextSteps, transcript: p.transcript, visibleToClient: true, source: d.source,
    };
    await store.put('meeting', m.id, m, meta.meeting(m));
  }
  if (d.docId) await store.put('meetingdoc', d.docId, { meetingId: m.id });
  if (m.clientId) {
    await refreshVoiceFor(store, services, m.clientId).catch((e) => console.error('Voice profile failed:', e));
    await tasksFromMeeting(store, services, m.id).catch((e) => console.error('Finding tasks failed:', e));
  }
  return { id: m.id, clientId: m.clientId, duplicate: false, meeting: m };
}

/**
 * Builds a client's launch from their intake answers and the team's launch setup: the website
 * gets its pricing and offer, the pre-registration page is made, and both email sequences are
 * written. Drafts are updated in place; anything the client has already seen gets a new version
 * that waits for REPS approval. Returns a line per thing done, for the team.
 */
export async function buildLaunch(store: DocStore, services: Services, clientId: string): Promise<string[]> {
  const [launch, subs, client, voice] = await Promise.all([
    store.get<LaunchDoc>('launch', clientId), store.list<Submission>('submission', { clientId, limit: 1 }),
    store.get<ClientRec>('client', clientId), store.get<VoiceProfile>('voice', clientId),
  ]);
  if (!launch) throw new AccessError('Fill in the launch setup first.', 400);
  if (!subs[0] || !client) throw new AccessError('This client has no intake form yet.', 400);
  const a = withLaunch(subs[0].answers, launch.setup);
  if (!launchOf(a).date) throw new AccessError('Add the launch date first.', 400);
  const notes: string[] = [];

  const [site1, pre, mail] = await Promise.all([services.writeSiteCopy(a), services.writePreRegCopy(a), services.writeLaunchEmails(a, voiceForPrompt(voice))]);
  const spec = buildSpec(a, site1.copy, client.slug);
  const prereg = buildPreReg(a, pre.copy, spec);

  const current = await store.get<Site>('site', clientId);
  if (current && !isTemplateSite(current)) {
    // Sites made in Claude: refresh the design files for the team to review and commit.
    if (current.specs?.home?.design) spec.design = current.specs.home.design;
    const saved = await saveDesigns(store, services, clientId, client.name, { home: spec, prereg }, 'Updated with the launch setup.');
    const repo = current.github?.repo;
    notes.push(`${saved.map((d) => `"${d.file}"`).join(' and ')} saved for review in Claude.${repo ? ` Commit them to ${repo} when they're ready and they'll appear in the Website section.` : ''}`);
  } else await store.mutate<Site>('site', clientId, (x) => {
    const latest = x.versions.find((v) => (v.state ?? 'published') === 'published');
    const keep = (key: string) => latest?.pages.find((p) => p.key === key)?.id ?? services.newId();
    // Keep the look the team picked for this client.
    const before = latest?.pages.find((p) => p.key === 'home')?.spec;
    if (before && !isPreReg(before) && before.design && before.design !== 'shapeup') spec.design = before.design;
    const pages = [
      { id: keep('home'), key: 'home', name: 'Homepage', path: ' · Homepage', kind: 'template' as const, spec },
      { id: keep('prereg'), key: 'prereg', name: 'Pre-registration', path: ' · Pre-registration', kind: 'template' as const, spec: prereg },
    ];
    if (x.status === 'draft' && latest) {
      latest.pages = pages;
      latest.sentNote = 'Built from the intake form and launch setup';
      x.statusNote = 'Launch setup added. Check it over, then send it to the client.';
      notes.push('Website draft updated with the offer and pricing, and the pre-registration page added.');
    } else {
      const n = `v${x.versions.filter((v) => v.state !== 'rejected').length + 1}`;
      x.versions.forEach((v) => { if (v.state === 'pending') v.state = 'rejected'; });
      x.versions.unshift({
        id: services.newId(), version: n, label: `${n} · Launch details added`, state: 'pending', basedOn: latest?.id,
        sentNote: 'Updated from the launch setup', createdAt: new Date().toISOString(), pages, comments: [],
        summary: 'Offer, pricing and pre-registration page added from the launch setup.', changes: [], unresolved: [],
      });
      notes.push(`Website ${n} with the offer and pre-registration page is waiting in Approvals.`);
    }
  }, meta.site);

  const existing = await store.get<EmailCampaign>('campaign', clientId);
  if (!existing || existing.status === 'draft') {
    const c = buildCampaign(a, clientId, mail.emails, mail.by);
    c.versions[0].id = services.newId();
    if (mail.by === 'claude') c.versions[0].sentNote = 'Written by Claude from the intake form and launch setup';
    await store.put('campaign', clientId, c, meta.campaign(c));
    notes.push(existing ? 'Launch emails rewritten (still a draft).' : 'Both launch email sequences written as a draft.');
  } else {
    await store.mutate<EmailCampaign>('campaign', clientId, (c) => Object.assign(c, {
      launchDate: launchOf(a).date, websiteUrl: launchOf(a).websiteUrl, discountCode: launchOf(a).code, offer: launchOf(a).offer,
    }), meta.campaign);
    notes.push('The client has already seen their emails, so only the launch date, link and code were updated. Use Rewrite in Agency · Emails if the copy needs to change.');
  }
  return notes;
}

/* The backend ------------------------------------------------------------------------- */

/**
 * Every dashboard action, with its access rules. The browser calls these through
 * /api/rpc in production, or directly against the example data in the preview.
 */
export function createBackend(store: DocStore, services: Services, who: () => Promise<ViewerRec | null>, mode: 'demo' | 'live'): Backend {
  const wait = <T,>(x: T, ms = 120) => (services.pause ? services.pause(ms).then(() => x) : Promise.resolve(x));
  const signedIn = async () => {
    const v = await who();
    if (!v) throw new AccessError('Please sign in again.', 401);
    return v;
  };
  const admin = async () => {
    const v = await signedIn();
    if (!v.isAdmin) throw new AccessError('Only the REPS team can do that.');
    return v;
  };
  /** The viewer, if they may see this client's account. */
  const access = async (clientId: string) => {
    const v = await signedIn();
    if (v.isAdmin) return v;
    const c = await store.get<ClientRec>('client', clientId);
    if (!c || !c.members.includes(v.id)) throw new AccessError('You don’t have access to this account.');
    return v;
  };
  const actor = (v: ViewerRec) => (v.isAdmin ? 'REPS team' : v.name);
  const leadClient = async (leadId: string) => {
    const l = await store.get<Lead>('lead', leadId);
    if (!l) throw new AccessError('Lead not found.', 404);
    await access(l.clientId);
    return l;
  };
  const site = (clientId: string, fn: (s: Site) => void) => store.mutate<Site>('site', clientId, fn, meta.site);
  /** Launch emails are keyed by client id; follow-up flows by "<clientId>~<flowId>". */
  const campaign = (key: string, fn: (c: EmailCampaign) => void) => store.mutate<EmailCampaign>('campaign', key, fn, meta.campaign);
  const inviteFor = async (clientId: string, what: 'website' | 'emails') => {
    const c = await store.get<ClientRec>('client', clientId);
    if (!c?.contactEmail) return;
    const u = await ensureUser(store, services, c.contactEmail, c.contactName || c.name);
    if (!c.members.includes(u.id)) await store.mutate<ClientRec>('client', clientId, (x) => { x.members = [...new Set([...x.members, u.id])]; }, meta.client);
    await services.sendInvite(u, c.name, what);
  };

  /**
   * Saves ad results for a client. Rows already there for the same days are replaced: for a CSV
   * only the campaigns in the file, for a Meta sync every campaign (Meta sends the whole day).
   */
  const putAdRows = async (clientId: string, list: AdRowInput[], scope: 'campaigns' | 'days', now: string, account?: { id: string; legacy?: boolean }) => {
    const n = (v: unknown) => { const k = Number(v); return isFinite(k) && k >= 0 ? Math.round(k * 100) / 100 : 0; };
    const t = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
    const rows: AdRow[] = [];
    for (const r of list) {
      const date = cleanDay(r.date); const campaign = t(r.campaign);
      if (!date || !campaign) continue;
      const adset = t(r.adset), ad = t(r.ad);
      rows.push({
        id: `${clientId}~${date}~${shortHash(`${account ? `${account.id}|` : ''}${campaign}|${adset}|${ad}`)}`, clientId, date, ...(account ? { account: account.id } : {}),
        ...(cleanDay(r.endDate) && cleanDay(r.endDate) !== date ? { endDate: cleanDay(r.endDate) } : {}),
        campaign, adset, ad, spend: n(r.spend), impressions: n(r.impressions), reach: n(r.reach), clicks: n(r.clicks),
        results: n(r.results), resultType: t(r.resultType, 60) || undefined, metaLeads: n(r.metaLeads), purchases: n(r.purchases), ...(n(r.follows) ? { follows: n(r.follows) } : {}), value: n(r.value),
        delivery: t(r.delivery, 40) || undefined, importedAt: now,
      });
    }
    const dates = new Set(rows.map((r) => r.date)), names = new Set(rows.map((r) => r.campaign));
    const old = await store.list<AdRow>('adrow', { clientId });
    const keep = new Set(rows.map((r) => r.id));
    // From Meta: the whole day for this ad account (plus rows from before accounts were recorded). From a CSV: the campaigns in the file.
    const mine = (r: AdRow) => (account ? r.account === account.id || (Boolean(account.legacy) && !r.account) : true);
    const gone = old.filter((r) => dates.has(r.date) && mine(r) && (scope === 'days' || names.has(r.campaign)) && !keep.has(r.id));
    for (let i = 0; i < gone.length; i += 50) await Promise.all(gone.slice(i, i + 50).map((r) => store.del('adrow', r.id)));
    for (let i = 0; i < rows.length; i += 50) await Promise.all(rows.slice(i, i + 50).map((r) => store.put('adrow', r.id, r, { clientId, sort: r.date })));
    const sorted = [...dates].sort();
    return { rows: rows.length, replaced: gone.length, campaigns: names.size, from: sorted[0], to: sorted[sorted.length - 1], names };
  };

  /**
   * A traffic report from the client's GA4 (kept for 15 minutes, as GA4 is slower than our own
   * numbers), with opt-ins from the dashboard's leads. Problems come back in the report, not as errors.
   */
  const ga4Report = async (clientId: string, propertyId: string, leads: Lead[], start: string, end: string): Promise<TrafficReport> => {
    const empty = (error: string): TrafficReport => ({ ...trafficReport([], [], [], null, start, end), source: 'ga4', ga4PropertyId: propertyId, error });
    const key = await store.get<Ga4Key>('ga4key', 'agency');
    if (!key) return empty('The Google service account key was removed. Add it again in Data source.');
    if (!services.ga4) return empty('GA4 numbers load on the live dashboard, not in the preview.');
    const ck = `${clientId}~${propertyId}~${start}~${end}`;
    const cached = await store.get<{ key: string; at: string; data: ReturnType<typeof readGa4> }>('ga4cache', ck);
    let data = cached && Date.now() - Date.parse(cached.at) < 15 * 60_000 ? cached.data : null;
    let at = cached?.at ?? new Date().toISOString();
    if (!data) {
      try {
        data = readGa4(clientId, start, await services.ga4(key, propertyId, ':batchRunReports', ga4Requests(start, end)));
        at = new Date().toISOString();
        await store.put('ga4cache', ck, { key: ck, at, data }, { clientId, sort: at });
      } catch (e) {
        if (cached) data = cached.data; else return empty(e instanceof Error ? e.message : String(e));
      }
    }
    const info: PvInfo = { clientId, firstViewAt: `${start}T00:00:00.000Z`, lastViewAt: at, hosts: data.hosts };
    const r = trafficReport(data.pages, data.days, leads, info, start, end);
    // GA4 counts each person once across the whole range, which is the better number to divide by.
    return { ...r, source: 'ga4', ga4PropertyId: propertyId, views: data.views, visitors: data.visitors, conversion: data.visitors ? r.optins / data.visitors : null, sources: data.sources, mobileShare: data.mobileShare };
  };

  /** The agency's Meta connections, with their tokens (server side only). The first one was saved under "agency". */
  const metaConns = async () => (await store.list<MetaConnStored>('metaconn')).map((c) => ({ ...c, id: c.id ?? 'agency', label: c.label ?? 'REPS Business Manager' }));
  const metaGet = (): MetaGet => {
    if (!services.metaGet) throw new AccessError('Meta connects on the live dashboard, not in the preview.', 400);
    return services.metaGet;
  };
  /** A client's links, reading the older single-account form too. */
  const linksOf = (a?: MetaAdsAccount | null): MetaAdLink[] => {
    if (!a) return [];
    if (a.links) return a.links;
    return a.adAccountId && a.connected ? [{ accountId: a.adAccountId, connectionId: 'agency', accountName: a.accountName, lastSyncAt: a.lastSyncAt, lastSyncError: a.lastSyncError }] : [];
  };
  const saveLinks = async (clientId: string, change: (links: MetaAdLink[], a: MetaAdsAccount) => void) => {
    // mutate only changes a doc that exists, so create the client's Meta set-up first if needed.
    if (!(await store.get('metaads', clientId))) await store.put('metaads', clientId, { clientId, currency: 'GBP', connected: false } satisfies MetaAdsAccount, { clientId });
    return store.mutate<MetaAdsAccount>('metaads', clientId, (a) => {
      const links = linksOf(a).map((l) => ({ ...l }));
      change(links, a);
      a.links = links; a.connected = links.length > 0;
      delete a.adAccountId; delete a.accountName;
      a.lastSyncAt = links.map((l) => l.lastSyncAt).filter(Boolean).sort().pop();
      const errs = links.filter((l) => l.lastSyncError);
      if (errs.length) a.lastSyncError = errs.map((l) => `${l.accountName ?? l.accountId}: ${l.lastSyncError}`).join(' ');
      else delete a.lastSyncError;
    }, () => ({ clientId }));
  };

  /**
   * Pulls a client's results from each linked ad account: 90 days the first time, then the last 7
   * (Meta keeps adjusting recent days). A filter keeps only that client's campaigns from a shared account.
   */
  const syncClientAds = async (clientId: string) => {
    const acct = await store.get<MetaAdsAccount>('metaads', clientId);
    const links = linksOf(acct);
    if (!links.length) throw new AccessError('This client isn’t linked to a Meta ad account yet.', 400);
    const conns = new Map((await metaConns()).map((c) => [c.id, c]));
    const get = metaGet();
    const now = new Date().toISOString();
    const until = now.slice(0, 10);
    const legacy = Boolean(acct && !acct.links && !acct.lastImportAt);
    let total = 0;
    const results: { accountId: string; error?: string; since: string }[] = [];
    const mine = await store.list<AdCampaign>('adcampaign', { clientId });
    for (const link of links) {
      const since = new Date(Date.now() - (link.lastSyncAt ? 6 : 89) * 864e5).toISOString().slice(0, 10);
      const conn = conns.get(link.connectionId);
      if (!conn?.token) { results.push({ accountId: link.accountId, error: 'Its Meta connection was removed. Link it again from another connection.', since }); continue; }
      const f = link.filter?.trim().toLowerCase();
      const keepName = (n: string) => !f || n.toLowerCase().includes(f);
      try {
        const [rows, camps] = await Promise.all([
          metaInsights(get, conn.token, link.accountId, since, until),
          metaCampaigns(get, conn.token, link.accountId).catch(() => [] as Awaited<ReturnType<typeof metaCampaigns>>),
        ]);
        const r = await putAdRows(clientId, rows.filter((x) => keepName(x.campaign)), 'days', now, { id: link.accountId, legacy });
        total += r.rows;
        // Keep campaign status and budget in step with Meta, without touching the team's own settings.
        for (const mc of camps) {
          if (!keepName(mc.name)) continue;
          const have = mine.find((c) => c.metaId === mc.id) ?? mine.find((c) => c.name.toLowerCase() === mc.name.toLowerCase());
          if (have) await store.mutate<AdCampaign>('adcampaign', have.id, (c) => { c.name = mc.name; c.status = mc.status; c.metaId = mc.id; c.dailyBudget = mc.dailyBudget ?? c.dailyBudget; c.updatedAt = now; }, meta.adcampaign);
          else if (r.names.has(mc.name) || mc.status === 'active') {
            const c: AdCampaign = { id: services.newId(), clientId, name: mc.name, status: mc.status, metaId: mc.id, dailyBudget: mc.dailyBudget, createdAt: now, updatedAt: now };
            await store.put('adcampaign', c.id, c, meta.adcampaign(c));
            mine.push(c);
          }
        }
        results.push({ accountId: link.accountId, since });
      } catch (e) {
        results.push({ accountId: link.accountId, error: (e instanceof Error ? e.message : String(e)).slice(0, 300), since });
      }
    }
    await saveLinks(clientId, (ls) => {
      for (const l of ls) {
        const x = results.find((y) => y.accountId === l.accountId);
        if (!x) continue;
        if (x.error) l.lastSyncError = x.error; else { l.lastSyncAt = now; delete l.lastSyncError; }
      }
    });
    const failed = results.filter((x) => x.error);
    if (failed.length === results.length) throw new AccessError(`Meta didn’t send the results: ${failed[0].error}`, 502);
    return { rows: total, from: results.map((x) => x.since).sort()[0], to: until, failed: failed.length };
  };

  const metaPublic = async (): Promise<MetaConnectionPublic> => {
    const [conns, all, clients] = await Promise.all([metaConns(), store.list<MetaAdsAccount>('metaads'), store.list<ClientRec>('client')]);
    const label = new Map(conns.map((c) => [c.id, c.label]));
    const byClient = new Map(all.map((a) => [a.clientId, linksOf(a)]));
    return {
      connections: conns.map((c) => ({ id: c.id, label: c.label, name: c.name, connectedAt: c.connectedAt, refreshedAt: c.refreshedAt, error: c.error, accounts: c.accounts })),
      clients: clients.map((c) => ({
        clientId: c.id, clientName: c.name,
        links: (byClient.get(c.id) ?? []).map((l) => ({ ...l, connectionLabel: label.get(l.connectionId), missing: !label.has(l.connectionId) })),
      })).sort((x, y) => x.clientName.localeCompare(y.clientName)),
    };
  };

  return {
    mode,

    async getViewer() {
      const v = await who();
      return v ? { name: v.name, email: v.email, isAdmin: v.isAdmin } : null;
    },
    async signIn() {
      throw new AccessError('Sign in through /api/auth/login.', 400);
    },
    async signOut() {},

    /* Logins (agency only) */
    async getAppUrl() {
      await admin();
      return services.appUrl ? services.appUrl.replace(/\/$/, '') : null;
    },
    async listLogins() {
      await admin();
      const [users, clients] = await Promise.all([store.list<UserRec>('user'), store.list<ClientRec>('client')]);
      return wait(users.map((u): LoginInfo => ({
        id: u.id, name: u.name, email: u.email, isAdmin: Boolean(u.isAdmin), hasPassword: Boolean(u.passwordHash),
        clientIds: clients.filter((c) => c.members.includes(u.id)).map((c) => c.id), createdAt: u.createdAt, lastSignIn: u.lastSignIn,
      })).sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.name.localeCompare(b.name)));
    },
    async saveLogin(x) {
      const v = await admin();
      const email = String(x.email || '').trim().toLowerCase();
      const name = String(x.name || '').trim();
      if (!name) throw new AccessError('Please add their name.', 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccessError('Please add a valid email address.', 400);
      if (x.password) { const p = passwordProblem(x.password); if (p) throw new AccessError(p, 400); }
      const same = await store.byKey<UserRec>('user', email);
      if (same && same.id !== x.id) throw new AccessError('There is already a login with that email.', 400);
      let u: UserRec;
      if (x.id) {
        const cur = await store.get<UserRec>('user', x.id);
        if (!cur) throw new AccessError('Login not found.', 404);
        if (cur.isAdmin && cur.id !== v.id) throw new AccessError('Agency logins are managed in Cloudflare.', 400);
        const passwordHash = x.password ? await hashPassword(x.password) : cur.passwordHash;
        u = (await store.mutate<UserRec>('user', x.id, (d) => Object.assign(d, { name, email, passwordHash }), meta.user))!;
      } else {
        if (!x.password) throw new AccessError('Please set a password.', 400);
        u = { id: services.newId(), email, name, createdAt: new Date().toISOString(), passwordHash: await hashPassword(x.password) };
        await store.put('user', u.id, u, meta.user(u));
      }
      // Which client accounts they can open. Agency logins already see everything.
      const want = new Set(u.isAdmin ? [] : x.clientIds ?? []);
      for (const c of await store.list<ClientRec>('client')) {
        const has = c.members.includes(u.id);
        if (has !== want.has(c.id)) await store.mutate<ClientRec>('client', c.id, (d) => { d.members = want.has(c.id) ? [...new Set([...d.members, u.id])] : d.members.filter((m) => m !== u.id); }, meta.client);
      }
      return wait({ id: u.id, name: u.name, email: u.email, isAdmin: Boolean(u.isAdmin), hasPassword: Boolean(u.passwordHash), clientIds: [...want], createdAt: u.createdAt, lastSignIn: u.lastSignIn });
    },
    /* Stripe (agency only) */
    async getStripe(clientId) {
      await admin();
      return wait(stripePublic(clientId, await store.get<StripeSettings>('stripe', clientId)));
    },
    async saveStripe(clientId, x) {
      await admin();
      if (!(await store.get<ClientRec>('client', clientId))) throw new AccessError('Client not found.', 404);
      if (x.disconnect) { await store.del('stripe', clientId); return null; }
      const old = await store.get<StripeSettings>('stripe', clientId);
      const secret = String(x.signingSecret ?? '').trim();
      const key = String(x.apiKey ?? '').trim();
      if (secret && !/^whsec_\w{10,}$/.test(secret)) throw new AccessError('The signing secret starts with whsec_. Copy it again from the webhook in Stripe.', 400);
      if (key && !/^(rk|sk)_(live|test)_\w{10,}$/.test(key)) throw new AccessError('The key starts with rk_live_ (a restricted key). Copy it again from Stripe.', 400);
      const signingSecret = secret || old?.signingSecret || '';
      if (!signingSecret) throw new AccessError('Paste the signing secret from Stripe first.', 400);
      const s: StripeSettings = { ...(old ?? {}), clientId, signingSecret, apiKey: key || old?.apiKey, connectedAt: old?.connectedAt ?? new Date().toISOString() };
      await store.put('stripe', clientId, s, { clientId });
      return stripePublic(clientId, s);
    },
    async importStripe(clientId) {
      await admin();
      const s = await store.get<StripeSettings>('stripe', clientId);
      if (!s?.apiKey || !services.stripeGet) throw new AccessError('Add a read-only Stripe key first.', 400);
      const r = await importStripeHistory(stripeCtx(store, services, clientId, s));
      await store.mutate<StripeSettings>('stripe', clientId, (x) => { x.lastNote = r.note; x.lastEventAt = new Date().toISOString(); }, () => ({ clientId }));
      return wait(r, 300);
    },
    /* Calendly (agency only) */
    async getCalendly(clientId) {
      await admin();
      return wait(calendlyPublic(clientId, await store.get<CalendlySettings>('calendly', clientId)));
    },
    async saveCalendly(clientId, x) {
      await admin();
      const client = await store.get<ClientRec>('client', clientId);
      if (!client) throw new AccessError('Client not found.', 404);
      const old = await store.get<CalendlySettings>('calendly', clientId);
      const api = services.calendly;
      if (x.disconnect) {
        if (old?.webhookUri && api) await api(old.token, 'DELETE', old.webhookUri).catch(() => null);
        await store.del('calendly', clientId);
        return null;
      }
      const token = String(x.token ?? '').trim();
      if (!token) {
        // Only changing which call types count.
        if (!old) throw new AccessError('Paste the Calendly token first.', 400);
        const known = new Set(old.eventTypes.map((e) => e.uri));
        const only = (x.only ?? []).filter((u) => known.has(u));
        await store.mutate<CalendlySettings>('calendly', clientId, (s) => { s.only = only.length === old.eventTypes.length ? [] : only; }, () => ({ clientId }));
        return calendlyPublic(clientId, await store.get<CalendlySettings>('calendly', clientId));
      }
      if (!api) throw new AccessError('Calendly connects on the live dashboard, not in the preview.', 400);
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new AccessError('That doesn’t look like a Calendly token. Copy the whole personal access token again.', 400);
      const me = (await api(token, 'GET', '/users/me').catch((e) => { throw new AccessError(`Calendly didn’t accept that token: ${e instanceof Error ? e.message : e}`, 400); })).resource as Record<string, string>;
      const userUri = me.uri, orgUri = me.current_organization;
      const types = await api(token, 'GET', `/event_types?user=${encodeURIComponent(userUri)}&count=100`).catch(() => ({ collection: [] }));
      const eventTypes = ((types.collection as Record<string, unknown>[]) ?? []).map((e) => ({ uri: String(e.uri), name: String(e.name), active: Boolean(e.active) }));
      // Calendly sends each booking change to this client's own address, signed with a key only we know.
      if (old?.webhookUri) await api(old.token, 'DELETE', old.webhookUri).catch(() => null);
      const base = (services.publicUrl || '').replace(/\/$/, '');
      const url = `${base}/api/calendly/${client.slug}`;
      const signingKey = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
      const events = ['invitee.created', 'invitee.canceled', 'invitee_no_show.created', 'invitee_no_show.deleted'];
      let webhookUri: string | undefined;
      let note = 'Connected. Waiting for the first booking.';
      const create = () => api(token, 'POST', '/webhook_subscriptions', { url, events, organization: orgUri, user: userUri, scope: 'user', signing_key: signingKey });
      try {
        webhookUri = String((((await create()).resource) as Record<string, unknown>).uri);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/already exists/i.test(msg)) {
          // Left over from an earlier connection: replace it so it uses the new signing key.
          const subs = await api(token, 'GET', `/webhook_subscriptions?organization=${encodeURIComponent(orgUri)}&user=${encodeURIComponent(userUri)}&scope=user&count=100`).catch(() => ({ collection: [] }));
          for (const w of (subs.collection as Record<string, unknown>[]) ?? []) if (w.callback_url === url) await api(token, 'DELETE', String(w.uri)).catch(() => null);
          webhookUri = String((((await create()).resource) as Record<string, unknown>).uri);
        } else if (/upgrade|premium|plan|permission|403/i.test(msg)) {
          throw new AccessError('Calendly only sends booking updates on paid plans (Standard or above). Josh’s token works, but his plan needs upgrading before bookings can come through.', 400);
        } else {
          throw new AccessError(`Calendly wouldn’t set up booking updates: ${msg}`, 400);
        }
      }
      if (!base.startsWith('https://')) note = 'Connected, but the dashboard address isn’t https, so Calendly may not be able to reach it.';
      const s: CalendlySettings = {
        clientId, token, signingKey, webhookUri, userUri, orgUri, userName: me.name, userEmail: me.email, timezone: me.timezone || 'Europe/London',
        eventTypes, only: old?.only ?? [], connectedAt: old?.connectedAt ?? new Date().toISOString(), lastNote: note,
      };
      await store.put('calendly', clientId, s, { clientId });
      return calendlyPublic(clientId, s);
    },
    async importCalendly(clientId) {
      await admin();
      const s = await store.get<CalendlySettings>('calendly', clientId);
      if (!s?.token || !services.calendly) throw new AccessError('Connect Calendly first.', 400);
      const r = await importCalendlyBookings(calendlyCtx(store, services, clientId, s));
      await store.mutate<CalendlySettings>('calendly', clientId, (x) => { x.lastNote = r.note; x.lastEventAt = new Date().toISOString(); }, () => ({ clientId }));
      return wait(r, 300);
    },
    async removeLogin(id) {
      const v = await admin();
      const u = await store.get<UserRec>('user', id);
      if (!u) return;
      if (u.isAdmin || u.id === v.id) throw new AccessError('Agency logins are managed in Cloudflare.', 400);
      for (const c of await store.list<ClientRec>('client', {})) {
        if (c.members.includes(id)) await store.mutate<ClientRec>('client', c.id, (d) => { d.members = d.members.filter((m) => m !== id); }, meta.client);
      }
      await store.del('user', id);
    },

    async listClients() {
      const v = await signedIn();
      if (v.isAdmin) await seedStarter(store, services).catch((e) => console.error('Starter data failed', e));
      const all = await store.list<ClientRec>('client');
      const mine = v.isAdmin ? all : all.filter((c) => c.members.includes(v.id));
      return wait(mine.map(publicClient).sort((a, b) => a.name.localeCompare(b.name)));
    },
    async listLeads(clientId) {
      await access(clientId);
      return wait(await store.list<Lead>('lead', { clientId }));
    },
    async moveLead(lead, stage) {
      const l = await leadClient(lead.id);
      const v = await signedIn();
      const event: LeadEvent = { id: services.newId(), label: `Moved to ${STAGE_NAME[stage]} manually`, source: actor(v), at: new Date().toISOString() };
      await store.mutate<Lead>('lead', l.id, (x) => { x.stage = stage; x.events.unshift(event); }, meta.lead);
      return event;
    },
    async deleteLead(leadId) {
      // The client (for their own board) or the REPS team. Gone for good, for clearing out test sign-ups.
      const l = await leadClient(leadId);
      await store.del('lead', l.id);
    },
    async saveNotes(leadId, notes) {
      await leadClient(leadId);
      await store.mutate<Lead>('lead', leadId, (x) => { x.notes = notes; }, meta.lead);
    },

    /* Website */
    async getSite(clientId) {
      const v = await access(clientId);
      const s = await store.get<Site>('site', clientId);
      return wait(s ? (v.isAdmin ? s : siteForClient(s)) : null);
    },
    async addComment(c) {
      const v = await access(c.clientId);
      const s = await store.get<Site>('site', c.clientId);
      if (!s || (!v.isAdmin && s.status === 'draft')) throw new AccessError('This website isn’t ready for comments yet.');
      const { clientId, ...rest } = c;
      const saved: SiteComment = {
        ...rest, author: actor(v), role: v.isAdmin ? 'agency' : 'client', resolved: false,
        text: rest.text.slice(0, 4000), id: services.newId(), createdAt: new Date().toISOString(),
      };
      let placed = false;
      const ok = await site(clientId, (x) => {
        const ver = x.versions.find((y) => y.pages.some((p) => p.id === c.pageId) && (v.isAdmin || (y.state ?? 'published') === 'published'));
        if (!ver) return;
        // A client looking at an older version (a newer one arrived while the page was open):
        // put the comment on the version they now see, on the same page, so it isn't lost.
        const latest = latestPublished(x);
        if (!v.isAdmin && latest && latest.id !== ver.id) {
          const key = ver.pages.find((p) => p.id === c.pageId);
          const same = latest.pages.find((p) => (p.key ?? p.name) === (key?.key ?? key?.name)) ?? latest.pages[0];
          saved.pageId = same?.id ?? saved.pageId;
          latest.comments.push(saved);
        } else {
          ver.comments.push(saved);
        }
        placed = true;
      });
      if (!ok) throw new AccessError('Website not found.', 404);
      if (!placed) throw new AccessError('That page has changed. Refresh to see the latest version, then add your comment again.', 409);
      return saved;
    },
    async setCommentResolved(clientId, commentId, resolved) {
      await access(clientId);
      await site(clientId, (x) => x.versions.forEach((ver) => ver.comments.forEach((c) => { if (c.id === commentId) c.resolved = resolved; })));
    },
    async approveSite(clientId, versionId) {
      const v = await access(clientId);
      await site(clientId, (x) => {
        if (x.status === 'draft' && !v.isAdmin) throw new AccessError('This website isn’t ready yet.');
        x.versions.filter((ver) => ver.id === versionId).forEach((ver) => ver.comments.forEach((c) => (c.resolved = true)));
        x.status = 'approved';
        x.statusNote = `Approved just now by ${actor(v)}`;
      });
    },
    async sendSiteToClient(clientId) {
      await admin();
      await site(clientId, (x) => { x.status = 'review'; x.statusNote = 'Sent for review just now by REPS team'; });
      await inviteFor(clientId, 'website');
    },
    async requestChanges(clientId, versionId) {
      const v = await access(clientId);
      const s = await store.get<Site>('site', clientId);
      const base = s?.versions.find((x) => x.id === versionId && (x.state ?? 'published') === 'published');
      if (!s || !base) throw new AccessError('Website not found.', 404);
      if (s.status === 'draft' && !v.isAdmin) throw new AccessError('This website isn’t ready yet.');
      const open = base.comments.filter((c) => !c.resolved).length;
      if (!open) return { open: 0, pending: null };
      // The amend can take a minute with Claude. It runs before the reply, so nothing is lost if the worker stops.
      const pending = await makeAmendedVersion(s, base, services.amendSite, services.newId);
      await site(clientId, (x) => {
        x.status = 'changes';
        x.statusNote = `Changes requested just now by ${actor(v)}`;
        if (pending) {
          x.versions.forEach((ver) => { if (ver.state === 'pending') ver.state = 'rejected'; });
          x.versions.unshift(pending);
        }
      });
      return wait({ open, pending: v.isAdmin ? pending : null }, 900);
    },

    async submitOnboarding(raw) {
      const base = emptyAnswers();
      // The client only answers about themselves and their brand. The offer, pricing and launch
      // come later from the REPS team's launch setup.
      const a: OnboardingAnswers = {
        ...base, ...raw,
        contact: { ...base.contact, ...raw.contact }, business: { ...base.business, ...raw.business },
        domain: { ...base.domain, ...(raw.domain ?? {}) },
        offer: base.offer, leadMagnet: base.leadMagnet, launch: emptyLaunch(),
      };
      if (!a.business.brandName?.trim()) throw new AccessError('Please add your business name.', 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.contact.email || '')) throw new AccessError('Please add a valid email address.', 400);

      let slug = slugify(a.business.brandName);
      for (let n = 2; await store.byKey('client', slug); n++) slug = `${slugify(a.business.brandName)}-${n}`;
      const clientId = services.newId();
      const now = new Date().toISOString();
      const client: ClientRec = {
        id: clientId, slug, name: a.business.brandName.trim(), growthNote: 'Site not live yet', revenueNote: 'No sales yet',
        contactName: a.business.coachName || a.contact.name, contactEmail: a.contact.email.toLowerCase(), meetingEmails: [], members: [], createdAt: now,
      };
      await store.put('client', clientId, client, meta.client(client));
      const sub: Submission = { id: services.newId(), clientId, submittedAt: now, answers: a };
      await store.put('submission', sub.id, sub, meta.submission(sub));

      // Calls already held with this person (e.g. the sales call) move into their new account.
      const prior = (await store.list<Meeting>('meeting', { clientId: null })).filter((m) => m.attendees.includes(client.contactEmail!));
      for (const m of prior) await store.mutate<Meeting>('meeting', m.id, (x) => { x.clientId = clientId; }, meta.meeting);
      if (prior.length) await refreshVoiceFor(store, services, clientId).catch(() => null);

      // The first design of the website, from their branding, goes to the team to review in Claude.
      // The Website section stays empty until the final design is committed to the client's repo.
      const site1 = await services.writeSiteCopy(a);
      const spec = buildSpec(a, site1.copy, slug);
      const repo = services.siteRepoFor(slug);
      const s: Site = {
        clientId, status: 'draft', statusNote: 'We’re designing your website.',
        contact: client.contactName ?? client.name, domain: a.domain.name || client.name, versions: [],
        github: repo ? { repo, branch: 'main', autoPublish: false } : undefined,
      };
      await store.put('site', clientId, s, meta.site(s));
      await saveDesigns(store, services, clientId, client.name, { home: spec },
        site1.by === 'claude' ? 'Made from the intake form, copy written by Claude.' : 'Made from the intake form.');
      return wait({ clientId, slug, copyBy: site1.by }, 1800);
    },

    /* Launch setup (filled in by REPS after the intake form) */
    async listLaunchSetups() {
      await admin();
      return wait(await store.list<LaunchDoc>('launch'));
    },
    async getLaunchSetup(clientId) {
      await admin();
      return wait(await store.get<LaunchDoc>('launch', clientId));
    },
    async saveLaunchSetup(clientId, setup, build) {
      const v = await admin();
      const old = await store.get<LaunchDoc>('launch', clientId);
      const doc: LaunchDoc = { clientId, setup, savedAt: new Date().toISOString(), savedBy: actor(v), builtAt: old?.builtAt };
      await store.put('launch', clientId, doc, { clientId, sort: doc.savedAt });
      if (!build) return { built: false, notes: ['Saved.'] };
      const notes = await buildLaunch(store, services, clientId);
      await store.mutate<LaunchDoc>('launch', clientId, (x) => { x.builtAt = new Date().toISOString(); }, () => ({ clientId, sort: doc.savedAt }));
      return wait({ built: true, notes }, 1500);
    },

    /* Agency */
    async listAllLeads() {
      await admin();
      return wait(await store.list<Lead>('lead'));
    },
    async listSites() {
      await admin();
      return wait(await store.list<Site>('site'));
    },
    async saveSiteSource(clientId, src) {
      await admin();
      const repo = src.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      const ok = await site(clientId, (x) => {
        const live = (src.liveUrl ?? x.github?.liveUrl ?? '').trim().slice(0, 300);
        const liveUrl = live ? (/^https?:\/\//i.test(live) ? live : `https://${live}`) : undefined;
        x.github = repo ? { ...(x.github ?? {}), repo, branch: src.branch?.trim() || 'main', autoPublish: Boolean(src.autoPublish), liveUrl } as SiteSource : undefined;
      });
      if (!ok) throw new AccessError('This client has no website yet.', 404);
    },
    async setSiteDesign(clientId, design) {
      await admin();
      const look = LOOKS.find((l) => l.id === design);
      if (!look) throw new AccessError('Unknown website look.', 400);
      const current = await store.get<Site>('site', clientId);
      if (current && !isTemplateSite(current)) {
        const home = current.specs?.home;
        if (!home) throw new AccessError('There’s no generated design for this client.', 400);
        const client = await store.get<ClientRec>('client', clientId);
        await saveDesigns(store, services, clientId, client?.name ?? home.brand.name, { home: { ...home, design } }, `Redrawn in the ${look.name} look.`);
        return wait({ pending: false, file: true }, 300);
      }
      let result: { pending: boolean } | null = null;
      const ok = await site(clientId, (x) => {
        const latest = x.versions.find((v) => (v.state ?? 'published') === 'published');
        const home = latest?.pages.find((p) => p.key === 'home' && p.kind === 'template' && p.spec && !isPreReg(p.spec));
        if (!latest || !home) throw new AccessError('Only generated websites can change their look.', 400);
        if ((home.spec as SiteSpec).design === design) { result = { pending: false }; return; }
        if (x.status === 'draft') {
          home.spec = { ...(home.spec as SiteSpec), design };
          result = { pending: false };
          return;
        }
        // The client has seen it: the new look waits in Approvals.
        const n = `v${x.versions.filter((v) => v.state !== 'rejected').length + 1}`;
        x.versions.forEach((v) => { if (v.state === 'pending') v.state = 'rejected'; });
        const pages = latest.pages.map((p) => (p.id === home.id ? { ...p, id: services.newId(), spec: { ...(p.spec as SiteSpec), design } } : { ...p, id: services.newId() }));
        x.versions.unshift({
          id: services.newId(), version: n, label: `${n} · ${look.name} look`, state: 'pending', basedOn: latest.id,
          sentNote: `Switched to the ${look.name} look`, createdAt: new Date().toISOString(), pages, comments: [],
          summary: `Same words and photos in the ${look.name} design.`, changes: [], unresolved: [],
        });
        result = { pending: true };
      });
      if (!ok || !result) throw new AccessError('This client has no website yet.', 404);
      return wait(result as { pending: boolean }, 300);
    },
    async syncSite(clientId) {
      await admin();
      return wait(await syncSiteFromGitHub(store, services, clientId), 300);
    },
    async approveVersion(clientId, versionId) {
      await admin();
      await site(clientId, (x) => {
        const ver = x.versions.find((y) => y.id === versionId);
        if (!ver) return;
        const shown = latestPublished(x); // what the client has been commenting on
        ver.state = 'published';
        ver.sentNote = `${ver.sentNote}, sent for review just now`;
        if (ver.commit) {
          // An update from GitHub doesn't answer the client's comments by itself: keep them open
          // on the new version, so they stay in Approvals until someone completes or rejects them.
          carryOpenComments(shown, ver);
        } else {
          // A revised version made from the comments: those comments are dealt with.
          x.versions.filter((y) => y.id === ver.basedOn).forEach((b) => b.comments.forEach((c) => (c.resolved = true)));
        }
        x.versions = [ver, ...x.versions.filter((y) => y.id !== ver.id)];
        x.status = 'review';
        x.statusNote = `${ver.version} sent for review just now by REPS team`;
      });
      await inviteFor(clientId, 'website');
    },
    async closeComments(clientId, commentIds, outcome, note) {
      await admin();
      let open = 0;
      const ok = await site(clientId, (x) => {
        const base = x.versions.find((v) => (v.state ?? 'published') === 'published');
        if (!base) return;
        const at = new Date().toISOString();
        const why = (note ?? '').trim().slice(0, 500);
        base.comments.forEach((c) => {
          if (!commentIds.includes(c.id) || c.resolved) return;
          Object.assign(c, { resolved: true, outcome, closedAt: at, ...(outcome === 'declined' && why ? { outcomeNote: why } : {}) });
        });
        open = base.comments.filter((c) => !c.resolved).length;
        if (!open && x.status === 'changes') {
          const done = base.comments.some((c) => c.outcome === 'done');
          const declined = base.comments.some((c) => c.outcome === 'declined');
          x.status = 'review';
          x.statusNote = done && declined ? 'Your changes have been made, with a note on any we left as they were. Take a look and approve when you’re happy.'
            : done ? 'Your changes have been made. Take a look and approve when you’re happy.'
            : 'The REPS team has gone through your requests. See the notes on each comment.';
        }
      });
      if (!ok) throw new AccessError('Website not found.', 404);
      return wait({ open }, 300);
    },
    async rejectVersion(clientId, versionId, note) {
      await admin();
      await site(clientId, (x) => {
        x.versions.filter((y) => y.id === versionId).forEach((y) => (y.state = 'rejected'));
        x.statusNote = note || 'The REPS team is making your changes';
      });
    },
    async listSubmissions() {
      await admin();
      return wait(await store.list<Submission>('submission'));
    },

    /* Launch emails and follow-up flows. "key" is the campaign key: the client id for launch emails. */
    async getEmails(key) {
      const v = await access(clientOfKey(key));
      const c = await store.get<EmailCampaign>('campaign', key);
      return wait(c ? (v.isAdmin ? c : campaignForClient(c)) : null);
    },
    async listEmails(clientId) {
      const v = await access(clientId);
      await seedFlows(store, services).catch((e) => console.error('Starter flows failed', e));
      const all = await store.list<EmailCampaign>('campaign', { clientId });
      return wait(all.map((c) => (v.isAdmin ? c : campaignForClient(c))).sort((a, b) => Number(isFlow(a)) - Number(isFlow(b))));
    },
    async listEmailCampaigns() {
      await admin();
      // Flows written for starting clients appear here even if this loads before the client list.
      await seedFlows(store, services).catch((e) => console.error('Starter flows failed', e));
      return wait(await store.list<EmailCampaign>('campaign'));
    },
    async addEmailComment(x) {
      const key = x.campaign ?? x.clientId;
      const v = await access(clientOfKey(key));
      const c = await store.get<EmailCampaign>('campaign', key);
      if (!c || (!v.isAdmin && c.status === 'draft')) throw new AccessError('These emails aren’t ready for comments yet.');
      const { clientId: _c, campaign: _k, versionId, ...rest } = x; // eslint-disable-line @typescript-eslint/no-unused-vars
      const saved: EmailComment = {
        ...rest, author: actor(v), role: v.isAdmin ? 'agency' : 'client', resolved: false, text: rest.text.slice(0, 4000),
        id: services.newId(), createdAt: new Date().toISOString(),
      };
      await campaign(key, (cc) => cc.versions.find((y) => y.id === versionId && (v.isAdmin || y.state === 'published'))?.comments.push(saved));
      return saved;
    },
    async setEmailCommentResolved(key, commentId, resolved) {
      await access(clientOfKey(key));
      await campaign(key, (c) => c.versions.forEach((ver) => ver.comments.forEach((x) => { if (x.id === commentId) x.resolved = resolved; })));
    },
    async sendEmailsToClient(key) {
      await admin();
      await campaign(key, (c) => { c.status = 'review'; c.statusNote = 'Sent for review just now by REPS team'; });
      await inviteFor(clientOfKey(key), 'emails');
    },
    async requestEmailChanges(key, versionId) {
      const clientId = clientOfKey(key);
      const v = await access(clientId);
      const c = await store.get<EmailCampaign>('campaign', key);
      const base = c?.versions.find((x) => x.id === versionId && x.state === 'published');
      if (!c || !base) throw new AccessError('These emails were not found.', 404);
      if (c.status === 'draft' && !v.isAdmin) throw new AccessError('These emails aren’t ready yet.');
      const open = base.comments.filter((x) => !x.resolved).length;
      if (!open) return { open: 0, pending: false };
      const voice = voiceForPrompt(await store.get<VoiceProfile>('voice', clientId));
      const pending = await makeAmendedEmails(c, base, services.amendEmails(voice), services.newId);
      await campaign(key, (x) => {
        x.status = 'changes';
        x.statusNote = `Changes requested just now by ${actor(v)}`;
        if (pending) {
          x.versions = x.versions.filter((y) => y.state !== 'pending');
          x.versions.unshift(pending);
        }
      });
      return wait({ open, pending: Boolean(pending) }, 900);
    },
    async approveEmails(key, versionId) {
      const v = await access(clientOfKey(key));
      const c = await store.get<EmailCampaign>('campaign', key);
      const ver = c?.versions.find((x) => x.id === versionId && x.state === 'published');
      if (!c || !ver) throw new AccessError('These emails were not found.', 404);
      if (c.status === 'draft' && !v.isAdmin) throw new AccessError('These emails aren’t ready yet.');
      await campaign(key, (x) => {
        x.versions.filter((y) => y.id === versionId).forEach((y) => y.comments.forEach((cm) => (cm.resolved = true)));
        x.status = 'approved';
        x.statusNote = `Approved just now by ${actor(v)}`;
      });
      // A follow-up flow runs as an automation in MailerLite, which the REPS team builds from the approved copy.
      // Already in MailerLite (approved before, then reworded): don't schedule a second copy.
      const ml: MailerLiteState = c.mailerlite.state === 'scheduled'
        ? { ...c.mailerlite, note: `Re-approved after edits (${ver.version}). These are already in MailerLite, so update the wording there by hand rather than scheduling again.` }
        : isFlow(c)
        ? { state: 'not_scheduled', note: `Approved. Build it as an automation in MailerLite that starts ${(c.flow?.trigger ?? 'when someone signs up').replace(/^W/, 'w')}, then sends these ${ver.emails.length} emails on the days shown.` }
        : await services.scheduleLaunch({ ...c, status: 'approved' }, ver.emails);
      await campaign(key, (x) => { x.mailerlite = ml; });
      return wait(v.isAdmin ? ml : { state: ml.state, note: '' }, 700);
    },
    async scheduleEmails(key) {
      await admin();
      const c = await store.get<EmailCampaign>('campaign', key);
      const ver = c?.versions.find((x) => x.state === 'published');
      if (!c || !ver || c.status !== 'approved') throw new AccessError('The client has to approve the emails first.', 400);
      if (isFlow(c)) throw new AccessError('Follow-up flows are set up as an automation in MailerLite, not scheduled from here.', 400);
      const ml = await services.scheduleLaunch(c, ver.emails);
      await campaign(key, (x) => { x.mailerlite = ml; });
      return wait(ml, 600);
    },
    async saveEmailTemplate(key, emailId) {
      await admin();
      const c = await store.get<EmailCampaign>('campaign', key);
      if (!c) throw new AccessError('These emails were not found.', 404);
      const ver = c.versions.find((x) => x.state === 'published') ?? c.versions[0];
      const e = ver?.emails.find((x) => x.id === emailId);
      if (!ver || !e) throw new AccessError('That email was not found.', 404);
      if (!services.saveEmailTemplate) throw new AccessError('MailerLite templates are made on the live dashboard, not in the preview.', 400);
      const label = `${c.brand.name} · ${campaignTitle(c)}`;
      let made: { templateId: string; name: string };
      try { made = await services.saveEmailTemplate(c, e, label); }
      catch (x) { throw new AccessError(`MailerLite: ${x instanceof Error ? x.message : x}`, 502); }
      const entry = { emailId: e.id, templateId: made.templateId, name: made.name, version: ver.version, at: new Date().toISOString() };
      await campaign(key, (x) => { x.mailerlite = { ...x.mailerlite, templates: [...(x.mailerlite.templates ?? []).filter((t) => t.emailId !== e.id), entry] }; });
      return entry;
    },
    async markFlowLive(key, live) {
      await admin();
      const c = await store.get<EmailCampaign>('campaign', key);
      if (!c || !isFlow(c)) throw new AccessError('This flow was not found.', 404);
      await campaign(key, (x) => {
        x.mailerlite = live
          ? { state: 'scheduled', note: 'Live in MailerLite as an automation.', at: new Date().toISOString() }
          : { state: 'not_scheduled', note: 'Marked as not live yet.' };
      });
    },
    async approveEmailVersion(key, versionId) {
      await admin();
      await campaign(key, (c) => {
        const ver = c.versions.find((x) => x.id === versionId);
        if (!ver) return;
        ver.state = 'published';
        ver.sentNote = `${ver.sentNote}, sent for review just now`;
        c.versions.filter((x) => x.id === ver.basedOn).forEach((b) => b.comments.forEach((x) => (x.resolved = true)));
        c.versions = [ver, ...c.versions.filter((x) => x.id !== ver.id)];
        c.status = 'review';
        c.statusNote = `${ver.version} sent for review just now by REPS team`;
      });
      await inviteFor(clientOfKey(key), 'emails');
    },
    async rejectEmailVersion(key, versionId, note) {
      await admin();
      await campaign(key, (c) => {
        c.versions.filter((x) => x.id === versionId).forEach((x) => (x.state = 'rejected'));
        c.statusNote = note || 'The REPS team is making your changes';
      });
    },
    async saveEmailEdits(key, emails) {
      await admin();
      const c = await store.get<EmailCampaign>('campaign', key);
      const count = (pendingEmailVersion(c) ?? latestEmailVersion(c) ?? c?.versions[0])?.emails.length ?? 12;
      if (!Array.isArray(emails) || emails.length !== count) throw new AccessError('Could not read the emails.', 400);
      await campaign(key, (cc) => { applyRepsEdits(cc, emails, services.newId); });
    },
    async saveEmailWording(key, versionId, emails) {
      // The client (or the team, from the client's Emails screen) rewords the emails directly.
      // It becomes a new version straight away, so the old wording stays in the version history.
      const v = await access(clientOfKey(key));
      const c = await store.get<EmailCampaign>('campaign', key);
      if (!c) throw new AccessError('These emails were not found.', 404);
      if (c.status === 'draft' && !v.isAdmin) throw new AccessError('These emails aren’t ready yet.');
      if (c.versions.some((x) => x.state === 'pending')) {
        throw new AccessError(v.isAdmin ? 'There’s a revised version waiting in Agency · Emails. Approve or discard it first.' : 'The REPS team is updating these emails right now. You can edit them once the new version is sent to you.', 409);
      }
      const latest = c.versions.find((x) => x.state === 'published');
      if (!latest || latest.id !== versionId) throw new AccessError('A newer version of these emails has come in. Refresh the page, then make your edits again.', 409);
      const clean = cleanEditedWording(latest.emails, emails);
      if (!clean) throw new AccessError('Could not read the emails. Refresh and try again.', 400);
      const who = actor(v);
      const made = makeEditedEmails(c, latest, clean, services.newId);
      if (!made) return { changed: 0, version: latest.version };
      const nv = {
        ...made, state: 'published' as const, amendedBy: v.isAdmin ? ('reps' as const) : ('client' as const),
        label: `${made.version} · Edited by ${who}`, sentNote: `Edited by ${who}`,
        summary: `${made.changes?.length ?? 0} edit${made.changes?.length === 1 ? '' : 's'} made by ${who}.`,
        // Comments still open carry over, so nothing waiting to be answered is lost.
        comments: latest.comments.filter((x) => !x.resolved).map((x) => ({ ...x })),
      };
      const wasApproved = c.status === 'approved';
      const live = c.mailerlite.state === 'scheduled';
      await campaign(key, (x) => {
        x.versions.unshift(nv);
        if (x.status === 'approved') x.status = 'review';
        x.statusNote = `Wording edited just now by ${who}`;
        if (wasApproved && live) x.mailerlite = { ...x.mailerlite, note: `${who} edited the wording after it went into MailerLite. Copy ${nv.version} into MailerLite so the new wording sends.` };
      });
      return wait({ changed: made.changes?.length ?? 0, version: nv.version, reopened: wasApproved }, 400);
    },
    async saveLaunchSettings(clientId, x) {
      await admin();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(x.launchDate)) throw new AccessError('Please add a launch date.', 400);
      await campaign(clientId, (c) => Object.assign(c, { launchDate: x.launchDate, websiteUrl: x.websiteUrl.trim(), discountCode: x.discountCode.trim().toUpperCase() }));
      // The countdown on the pre-registration page follows the launch date.
      await site(clientId, (s) => s.versions.forEach((ver) => ver.pages.forEach((p) => { if (p.spec && 'kind' in p.spec) p.spec.launchDate = x.launchDate; })));
    },
    async getMailerLite(clientId) {
      await admin();
      const s = await store.get<MailerLiteSettings>('mailerlite', clientId);
      if (!s) return null;
      const { apiKey, ...rest } = s;
      return { ...rest, hasKey: Boolean(apiKey) };
    },
    async saveMailerLite(clientId, x) {
      await admin();
      const old = await store.get<MailerLiteSettings>('mailerlite', clientId);
      const clean = (v: unknown) => String(v ?? '').trim();
      const s: MailerLiteSettings = {
        apiKey: clean(x.apiKey) || old?.apiKey || '', fromEmail: clean(x.fromEmail), fromName: clean(x.fromName),
        preregGroupId: clean(x.preregGroupId), publicGroupId: clean(x.publicGroupId), publicSegmentId: clean(x.publicSegmentId), useHtml: Boolean(x.useHtml),
      };
      await store.put('mailerlite', clientId, s, { clientId });
    },
    async rewriteEmails(clientId) {
      await admin();
      if (!services.claude) throw new AccessError('Rewriting in the client’s voice needs Claude, which isn’t connected yet.', 400);
      const [c, voice, subs] = await Promise.all([
        store.get<EmailCampaign>('campaign', clientId), store.get<VoiceProfile>('voice', clientId), store.list<Submission>('submission', { clientId, limit: 1 }),
      ]);
      if (!c) throw new AccessError('These emails were not found.', 404);
      if (isFlow(c)) throw new AccessError('Rewriting from calls is only for launch emails for now. Use Edit emails for this flow.', 400);
      if (c.status === 'approved') throw new AccessError('These emails are already approved.', 400);
      if (!voice) throw new AccessError('No voice profile yet. Add a call transcript for this client first.', 400);
      if (!subs[0]) throw new AccessError('No onboarding answers for this client.', 400);
      const a0 = subs[0].answers;
      const a = { ...a0, launch: { ...launchOf(a0), date: c.launchDate, websiteUrl: c.websiteUrl, code: c.discountCode, offerDays: String(c.offerDays) as '4' | '5' | '7' } };
      const { emails, by } = await services.writeLaunchEmails(a, voiceForPrompt(voice));
      if (by !== 'claude') throw new AccessError('Claude could not rewrite them just now. Please try again.', 502);
      await campaign(clientId, (cc) => {
        const changed = applyRepsEdits(cc, emails, services.newId);
        if (changed && changed.state === 'pending') {
          changed.amendedBy = 'claude';
          changed.label = `${changed.version} · Rewritten in their voice`;
          changed.summary = `All 12 emails rewritten by Claude in ${cc.contact || 'the client'}'s voice, from ${voice.meetingsUsed} call${voice.meetingsUsed === 1 ? '' : 's'}.`;
        }
      });
    },

    /* Meetings */
    async listMeetings(clientId) {
      if (clientId === undefined) {
        await admin();
        return wait(await store.list<Meeting>('meeting'));
      }
      const v = await access(clientId);
      const list = await store.list<Meeting>('meeting', { clientId });
      return wait(v.isAdmin ? list : list.filter((m) => m.visibleToClient));
    },
    async addMeeting(x) {
      await admin();
      const r = await ingestMeetingDoc(store, services, {
        title: x.title || 'Call', text: x.text, source: 'pasted', clientId: x.clientId,
        startedAt: x.date ? new Date(x.date).toISOString() : null,
      });
      const m = await store.get<Meeting>('meeting', r.id);
      if (!m) throw new AccessError('Could not save the call.', 500);
      return m;
    },
    async updateMeeting(id, patch) {
      await admin();
      const m = await store.mutate<Meeting>('meeting', id, (x) => {
        if ('clientId' in patch) x.clientId = patch.clientId ?? null;
        if ('visibleToClient' in patch) x.visibleToClient = Boolean(patch.visibleToClient);
      }, meta.meeting);
      // Remember the client's addresses from this call, so their future calls match on their own.
      if (patch.clientId && m) {
        await store.mutate<ClientRec>('client', patch.clientId, (c) => {
          c.meetingEmails = [...new Set([...c.meetingEmails, ...m.attendees.filter((e) => e !== c.contactEmail)])];
        }, meta.client);
        await refreshVoiceFor(store, services, patch.clientId).catch(() => null);
        await tasksFromMeeting(store, services, id).catch(() => 0);
      }
    },
    async deleteMeeting(id) {
      await admin();
      await store.del('meeting', id);
    },
    async getVoice(clientId) {
      await admin();
      return wait(await store.get<VoiceProfile>('voice', clientId));
    },
    async refreshVoice(clientId) {
      await admin();
      const before = await store.get<VoiceProfile>('voice', clientId);
      const v = await refreshVoiceFor(store, services, clientId);
      if (!v) throw new AccessError('No call transcripts for this client yet.', 400);
      if (before && v.updatedAt === before.updatedAt) throw new AccessError('Rebuilding needs Claude, which isn’t connected yet. The current profile is kept.', 400);
      return wait(v, 600);
    },
    async saveVoice(x) {
      await admin();
      const v: VoiceProfile = { ...x, by: 'reps', updatedAt: new Date().toISOString() };
      await store.put('voice', v.clientId, v, meta.voice(v));
    },

    /* Tasks */
    async listTasks(clientId) {
      if (clientId === undefined) {
        await admin();
        return wait(await store.list<Task>('task'));
      }
      const v = await access(clientId);
      const list = await store.list<Task>('task', { clientId });
      return wait(v.isAdmin ? list : list.filter((t) => t.assignee === 'client' && (t.status === 'open' || t.status === 'done')));
    },
    async addTask(clientId, x) {
      await admin();
      if (!x.title?.trim()) throw new AccessError('Add a task first.', 400);
      const clientName = String(x.clientName ?? '').trim().slice(0, 120);
      if (clientId && !(await store.get<ClientRec>('client', clientId))) throw new AccessError('Client not found.', 404);
      if (!clientId && !clientName) throw new AccessError('Pick a client or type their name.', 400);
      const now = new Date().toISOString();
      const t: Task = {
        id: services.newId(), clientId: clientId || '', clientName: clientId ? undefined : clientName,
        title: x.title.trim().slice(0, 300), detail: x.detail?.trim().slice(0, 8000) || undefined,
        status: x.assignee ? 'open' : 'suggested', assignee: x.assignee, assignedAt: x.assignee ? now : undefined,
        assignedOn: cleanDay(x.assignedOn) ?? (x.assignee ? now.slice(0, 10) : undefined),
        due: cleanDay(x.due), files: cleanFiles(x.files), createdAt: now, source: 'manual',
      };
      await store.put('task', t.id, t, meta.task(t));
      return t;
    },
    async updateTask(id, patch) {
      const t = await store.get<Task>('task', id);
      if (!t) throw new AccessError('Task not found.', 404);
      // Tasks for clients not on the dashboard are only ever seen by the team.
      const v = t.clientId ? await access(t.clientId) : await admin();
      if (!v.isAdmin) {
        const onlyStatus = Object.keys(patch).every((k) => k === 'status') && (patch.status === 'done' || patch.status === 'open');
        if (t.assignee !== 'client' || !onlyStatus) throw new AccessError('Only the REPS team can change that.');
      }
      await store.mutate<Task>('task', id, (x) => {
        if (patch.title !== undefined) x.title = patch.title.trim().slice(0, 300) || x.title;
        if (patch.detail !== undefined) x.detail = patch.detail.trim() || undefined;
        if (patch.due !== undefined) x.due = cleanDay(patch.due);
        if (patch.assignedOn !== undefined) x.assignedOn = cleanDay(patch.assignedOn);
        if (patch.files !== undefined) x.files = cleanFiles(patch.files);
        if (patch.clientId !== undefined || patch.clientName !== undefined) {
          const name = String(patch.clientName ?? '').trim().slice(0, 120);
          if (patch.clientId) { x.clientId = patch.clientId; x.clientName = undefined; }
          else if (name) { x.clientId = ''; x.clientName = name; }
        }
        if (patch.assignee !== undefined) {
          x.assignee = patch.assignee as Assignee | null;
          if (patch.assignee) { x.assignedAt = new Date().toISOString(); if (x.status === 'suggested') x.status = 'open'; }
        }
        if (patch.status !== undefined) {
          x.status = patch.status;
          if (patch.status === 'done') { x.doneAt = new Date().toISOString(); x.doneBy = actor(v); }
          else { x.doneAt = undefined; x.doneBy = undefined; }
        }
      }, meta.task);
    },
    /* Funnels: single campaign pages, apart from the main website */
    async listFunnels(clientId) {
      await access(clientId);
      return wait((await store.list<Funnel>('funnel', { clientId })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)));
    },
    async saveFunnel(clientId, x) {
      await admin();
      if (!(await store.get<ClientRec>('client', clientId))) throw new AccessError('Client not found.', 404);
      const name = String(x.name ?? '').trim().slice(0, 120);
      if (!name) throw new AccessError('Give the funnel a name.', 400);
      let url = String(x.url ?? '').trim();
      if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
      try { if (url) new URL(url); } catch { throw new AccessError('That page address doesn’t look right.', 400); }
      const forms = [...new Set((Array.isArray(x.forms) ? x.forms : []).map((f) => String(f).trim().slice(0, 120)).filter(Boolean))].slice(0, 12);
      const kinds = ['launch', 'challenge', 'waitlist', 'sales', 'webinar', 'other'];
      const fields = {
        name, url, forms, kind: (kinds.includes(x.kind) ? x.kind : 'other') as Funnel['kind'],
        status: (['draft', 'live', 'ended'].includes(x.status) ? x.status : 'live') as Funnel['status'],
        startsOn: cleanDay(x.startsOn), endsOn: cleanDay(x.endsOn), notes: String(x.notes ?? '').trim().slice(0, 2000) || undefined,
      };
      if (fields.startsOn && fields.endsOn && fields.endsOn < fields.startsOn) throw new AccessError('The end date is before the start date.', 400);
      if (x.id) {
        const old = await store.get<Funnel>('funnel', x.id);
        if (!old || old.clientId !== clientId) throw new AccessError('Funnel not found.', 404);
        await store.mutate<Funnel>('funnel', x.id, (f) => Object.assign(f, fields), meta.funnel);
        return (await store.get<Funnel>('funnel', x.id))!;
      }
      const f: Funnel = { id: services.newId(), clientId, createdAt: new Date().toISOString(), ...fields };
      await store.put('funnel', f.id, f, meta.funnel(f));
      return f;
    },
    async checkFunnel(id) {
      await admin();
      const f = await store.get<Funnel>('funnel', id);
      if (!f) throw new AccessError('Funnel not found.', 404);
      const hourAgo = new Date(Date.now() - 3600e3).toISOString();
      const hits = await store.list<FunnelHit>('fhit', { clientId: f.id, limit: 500 });
      const recentViews = hits.filter((h) => h.t >= hourAgo).length;
      let code: FunnelCheck['code'] = 'skipped';
      let pageNote = '';
      let oldCode = false;
      if (f.url) {
        try {
          const u = new URL(f.url); u.searchParams.set('reps_check', String(Date.now()));
          const res = await fetch(u.toString(), { headers: { 'cache-control': 'no-cache', 'user-agent': 'REPS tracking check' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
          if (!res.ok) { code = 'unreachable'; pageNote = `the page answered with an error (${res.status})`; }
          else {
            const html = (await res.text()).slice(0, 3_000_000);
            const ours = html.includes(`f:"${f.id}"`) || html.includes(`f:'${f.id}'`);
            oldCode = ours && html.includes('/api/track');
            code = ours ? 'found' : /REPS funnel tracking|\/api\/(track|fv)\b/.test(html) ? 'other' : 'missing';
          }
        } catch { code = 'unreachable'; pageNote = 'the page could not be opened from the dashboard'; }
      }
      const live = f.status === 'draft' ? ' The funnel is set to Draft, so views aren’t counted. Set it to Live.' : '';
      const views = recentViews ? ` ${recentViews} view${recentViews === 1 ? '' : 's'} in the last hour.` : '';
      const message =
        code === 'found' ? (recentViews || f.lastViewAt ? `Tracking code found on the page and working.${views}${live}` : (oldCode ? `Tracking code found on the page, but no views yet. It's the first version of the code, which some ad blockers stop. Copy the code again and replace it on the page, then open the page and check again.${live}` : `Tracking code found on the page. No views yet: open the page once in a normal browser window, then check again.${live}`))
        : code === 'other' ? `The page has tracking code, but it's for a different funnel. Copy this funnel's code and replace it.${live}`
        : code === 'missing' ? `No tracking code on the live page yet. If you've just committed it, give GitHub Pages or Cloudflare a minute to publish, then check again.${live}`
        : code === 'unreachable' ? `Couldn't check the page: ${pageNote}.${views || ' No views have come in yet.'}${live}`
        : `Add the page address to check it.${views}${live}`;
      return wait({ funnel: f, code, recentViews, message }, 300);
    },
    async getSiteTraffic(clientId, from, to) {
      await access(clientId);
      const today = new Date().toISOString().slice(0, 10);
      const [days, site, leads, info] = await Promise.all([
        store.list<PvDay>('pvday', { clientId, limit: 100000 }),
        store.list<PvSite>('pvsite', { clientId, limit: 5000 }),
        store.list<Lead>('lead', { clientId }),
        store.get<PvInfo>('pvinfo', clientId),
      ]);
      const end = cleanDay(to) ?? today;
      let start = cleanDay(from) ?? new Date(Date.parse(`${end}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      const src = await store.get<TrafficSource>('trafficsrc', clientId);
      if (src?.source === 'ga4' && src.ga4PropertyId) {
        if (from === 'all') start = new Date(Date.parse(`${end}T12:00:00Z`) - 729 * 864e5).toISOString().slice(0, 10);
        return wait(await ga4Report(clientId, src.ga4PropertyId, leads, start, end));
      }
      if (from === 'all') start = info?.firstViewAt.slice(0, 10) ?? end;
      if (start > end) throw new AccessError('The start date is after the end date.', 400);
      return wait(trafficReport(days, site, leads, info ?? null, start, end));
    },
    async getTrafficOverview(from, to) {
      await admin();
      const today = new Date().toISOString().slice(0, 10);
      const end = cleanDay(to) ?? today;
      const start = cleanDay(from) ?? new Date(Date.parse(`${end}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      if (start > end) throw new AccessError('The start date is after the end date.', 400);
      const len = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 864e5) + 1;
      const prevTo = new Date(Date.parse(`${start}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
      const prevFrom = new Date(Date.parse(`${prevTo}T12:00:00Z`) - (len - 1) * 864e5).toISOString().slice(0, 10);
      const [clients, srcs, infos] = await Promise.all([store.list<ClientRec>('client'), store.list<TrafficSource>('trafficsrc'), store.list<PvInfo>('pvinfo')]);
      const srcOf = new Map(srcs.map((x) => [x.clientId, x]));
      const infoOf = new Map(infos.map((x) => [x.clientId, x]));
      // Only clients with website numbers: GA4 connected, or the tracking code has seen a visit.
      const withData = clients.filter((c) => (srcOf.get(c.id)?.source === 'ga4' && srcOf.get(c.id)?.ga4PropertyId) || infoOf.has(c.id));
      const one = async (c: ClientRec): Promise<TrafficOverviewClient> => {
        const leads = await store.list<Lead>('lead', { clientId: c.id });
        const src = srcOf.get(c.id);
        let now: TrafficReport, before: TrafficReport;
        if (src?.source === 'ga4' && src.ga4PropertyId) {
          [now, before] = await Promise.all([ga4Report(c.id, src.ga4PropertyId, leads, start, end), ga4Report(c.id, src.ga4PropertyId, leads, prevFrom, prevTo)]);
        } else {
          const [days, site] = await Promise.all([store.list<PvDay>('pvday', { clientId: c.id, limit: 100000 }), store.list<PvSite>('pvsite', { clientId: c.id, limit: 5000 })]);
          const info = infoOf.get(c.id) ?? null;
          now = trafficReport(days, site, leads, info, start, end);
          before = trafficReport(days, site, leads, info, prevFrom, prevTo);
        }
        return {
          clientId: c.id, name: c.name, source: now.source, error: now.error,
          hosts: now.info?.hosts ?? [], lastViewAt: now.source === 'code' ? now.info?.lastViewAt : undefined,
          views: now.views, visitors: now.visitors, optins: now.optins, conversion: now.conversion,
          prev: { views: before.views, visitors: before.visitors, optins: before.optins, conversion: before.conversion },
          mobileShare: now.mobileShare, sources: now.sources, days: now.days, pages: now.pages.slice(0, 12),
        };
      };
      const out: TrafficOverviewClient[] = [];
      for (let i = 0; i < withData.length; i += 4) out.push(...(await Promise.all(withData.slice(i, i + 4).map(one))));
      return wait({ from: start, to: end, prevFrom, prevTo, clients: out.sort((x, y) => y.visitors - x.visitors || x.name.localeCompare(y.name)) } satisfies TrafficOverview);
    },
    async getTrafficSetup(clientId) {
      await admin();
      const [src, key] = await Promise.all([store.get<TrafficSource>('trafficsrc', clientId), store.get<Ga4Key>('ga4key', 'agency')]);
      return { source: src?.source ?? 'code', ga4PropertyId: src?.ga4PropertyId, serviceEmail: key?.clientEmail };
    },
    async saveGa4Key(json) {
      await admin();
      let key: Ga4Key;
      try { key = parseGa4Key(json); } catch (e) { throw new AccessError(e instanceof Error ? e.message : 'Not a key file.', 400); }
      await store.put('ga4key', 'agency', key, {});
      return { serviceEmail: key.clientEmail };
    },
    async setTrafficSource(clientId, x) {
      await admin();
      if (!(await store.get('client', clientId))) throw new AccessError('Client not found.', 404);
      const now = new Date().toISOString();
      if (x?.source === 'ga4') {
        const id = cleanPropertyId(x.propertyId ?? '');
        if (!/^\d{6,12}$/.test(id)) throw new AccessError('The GA4 property ID is a number like 412345678 (Admin › Property details). It isn’t the G- measurement ID.', 400);
        const key = await store.get<Ga4Key>('ga4key', 'agency');
        if (!key) throw new AccessError('Add the Google service account key first.', 400);
        if (!services.ga4) throw new AccessError('GA4 connects on the live dashboard, not in the preview.', 400);
        const d7 = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
        try { await services.ga4(key, id, ':runReport', { dateRanges: [{ startDate: d7, endDate: 'today' }], metrics: [{ name: 'screenPageViews' }] }); }
        catch (e) { throw new AccessError(e instanceof Error ? e.message : 'GA4 didn’t answer.', 400); }
        await store.put('trafficsrc', clientId, { clientId, source: 'ga4', ga4PropertyId: id, updatedAt: now } satisfies TrafficSource, { clientId });
      } else {
        const prev = await store.get<TrafficSource>('trafficsrc', clientId);
        await store.put('trafficsrc', clientId, { clientId, source: 'code', ga4PropertyId: prev?.ga4PropertyId, updatedAt: now } satisfies TrafficSource, { clientId });
      }
      for (const c of await store.list<{ key: string }>('ga4cache', { clientId })) await store.del('ga4cache', c.key);
      return { ok: true };
    },
    async getMetaAds(clientId, from, to) {
      await access(clientId);
      const today = new Date().toISOString().slice(0, 10);
      const [stored, rows, settings, leads, funnels] = await Promise.all([
        store.get<MetaAdsAccount>('metaads', clientId),
        store.list<AdRow>('adrow', { clientId }),
        store.list<AdCampaign>('adcampaign', { clientId }),
        store.list<Lead>('lead', { clientId }),
        store.list<Funnel>('funnel', { clientId }),
      ]);
      const account: MetaAdsAccount = stored ?? { clientId, currency: 'GBP', connected: false };
      const end = cleanDay(to) ?? today;
      let start = cleanDay(from) ?? new Date(Date.parse(`${end}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      if (from === 'all') start = rows.reduce((a, r) => (r.date < a ? r.date : a), end);
      if (start > end) throw new AccessError('The start date is after the end date.', 400);
      return wait(adsReport(account, rows, settings, leads, funnels.map((f) => ({ id: f.id, name: f.name })), start, end));
    },
    async importMetaAds(clientId, x) {
      await admin();
      if (!(await store.get('client', clientId))) throw new AccessError('Client not found.', 404);
      const list = Array.isArray(x?.rows) ? x.rows.slice(0, 20000) : [];
      if (!list.length) throw new AccessError('There are no rows to import.', 400);
      const now = new Date().toISOString();
      const r = await putAdRows(clientId, list, 'campaigns', now);
      if (!r.rows) throw new AccessError('None of the rows had a campaign name and a date.', 400);
      const prev = await store.get<MetaAdsAccount>('metaads', clientId);
      const account: MetaAdsAccount = {
        ...(prev ?? { clientId, connected: false }), clientId,
        currency: /^[A-Z]{3}$/.test(String(x.currency)) ? String(x.currency) : prev?.currency ?? 'GBP',
        lastImportAt: now, lastImportName: String(x.fileName ?? '').trim().slice(0, 120) || undefined, lastImportRange: [r.from, r.to],
      };
      await store.put('metaads', clientId, account, { clientId });
      return wait({ rows: r.rows, replaced: r.replaced, campaigns: r.campaigns, from: r.from, to: r.to });
    },
    async getMetaOverview(from, to) {
      await admin();
      const today = new Date().toISOString().slice(0, 10);
      const end = cleanDay(to) ?? today;
      const start = cleanDay(from) ?? new Date(Date.parse(`${end}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      if (start > end) throw new AccessError('The start date is after the end date.', 400);
      const len = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 864e5) + 1;
      const prevTo = new Date(Date.parse(`${start}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
      const prevFrom = new Date(Date.parse(`${prevTo}T12:00:00Z`) - (len - 1) * 864e5).toISOString().slice(0, 10);
      const [clients, accounts] = await Promise.all([store.list<ClientRec>('client'), store.list<MetaAdsAccount>('metaads')]);
      const acct = new Map(accounts.map((a) => [a.clientId, a]));
      const out: MetaOverviewClient[] = [];
      for (const c of clients) {
        const rows = await store.list<AdRow>('adrow', { clientId: c.id });
        const a = acct.get(c.id);
        const linked = linksOf(a).length > 0;
        if (!rows.length && !linked) continue;
        const [settings, leads, funnels] = await Promise.all([
          store.list<AdCampaign>('adcampaign', { clientId: c.id }), store.list<Lead>('lead', { clientId: c.id }), store.list<Funnel>('funnel', { clientId: c.id }),
        ]);
        const account: MetaAdsAccount = a ?? { clientId: c.id, currency: 'GBP', connected: false };
        const fl = funnels.map((f) => ({ id: f.id, name: f.name }));
        const now = adsReport(account, rows, settings, leads, fl, start, end);
        const before = adsReport(account, rows, settings, leads, fl, prevFrom, prevTo);
        out.push({
          clientId: c.id, name: c.name, currency: account.currency, linked,
          lastSyncAt: a?.lastSyncAt, lastSyncError: a?.lastSyncError,
          totals: now.totals, out: now.out, days: now.days,
          prev: { spend: before.totals.spend, leads: before.out.leads, cpl: before.out.cpl, roas: before.out.roas, booked: before.out.booked, revenue: before.out.revenue, follows: before.totals.follows },
          campaigns: now.campaigns.filter((x) => x.m.spend > 0 || x.out.leads > 0).slice(0, 15).map((x) => ({
            name: x.name, status: x.status, spend: x.m.spend, leads: x.out.leads, cpl: x.out.cpl, booked: x.out.booked, revenue: x.out.revenue, roas: x.out.roas, results: x.m.results, ctr: x.m.ctr, follows: x.m.follows,
          })),
        });
      }
      return wait({ from: start, to: end, prevFrom, prevTo, clients: out.sort((x, y) => y.totals.spend - x.totals.spend || x.name.localeCompare(y.name)) } satisfies MetaOverview);
    },
    async getMetaConnection() {
      await admin();
      return wait(await metaPublic());
    },
    async connectMeta(x) {
      await admin();
      const tk = String(x?.token ?? '').trim();
      const conns = await metaConns();
      const existing = x?.id ? conns.find((c) => c.id === x.id) : undefined;
      if (x?.id && !existing) throw new AccessError('That connection was removed. Add it again.', 404);
      const label = String(x?.label ?? '').trim().slice(0, 80) || existing?.label || (conns.length ? `Meta connection ${conns.length + 1}` : 'REPS Business Manager');
      if (existing && !tk) {
        // Only renaming.
        await store.mutate<MetaConnStored>('metaconn', existing.id, (c) => { c.label = label; c.id = existing.id; }, () => ({}));
        return wait(await metaPublic());
      }
      if (!/^[A-Za-z0-9_-]{60,}$/.test(tk)) throw new AccessError('That doesn’t look like a Meta access token. Copy the whole token again (it’s a long string starting EAA).', 400);
      const get = metaGet();
      const me = await metaWhoAmI(get, tk).catch((e) => { throw new AccessError(`Meta didn’t accept that token: ${e instanceof Error ? e.message : e}`, 400); });
      const accounts = await metaAdAccounts(get, tk).catch((e) => { throw new AccessError(`Connected, but Meta wouldn’t list the ad accounts: ${e instanceof Error ? e.message : e}. Check the token has ads_read.`, 400); });
      const dupe = conns.find((c) => c.userId === me.id && c.id !== existing?.id);
      if (dupe) throw new AccessError(`That token is for ${me.name}, which is already connected as “${dupe.label}”. Use Replace token on it instead.`, 400);
      const now = new Date().toISOString();
      const id = existing?.id ?? services.newId();
      await store.put('metaconn', id, { id, label, token: tk, name: me.name, userId: me.id, connectedAt: existing?.connectedAt ?? now, refreshedAt: now, accounts } satisfies MetaConnStored, {});
      return wait(await metaPublic());
    },
    async refreshMetaAccounts(connectionId) {
      await admin();
      const conns = (await metaConns()).filter((c) => !connectionId || c.id === connectionId);
      if (!conns.length) throw new AccessError('Connect Meta first.', 400);
      const errors: string[] = [];
      for (const conn of conns) {
        try {
          const accounts = await metaAdAccounts(metaGet(), conn.token);
          await store.mutate<MetaConnStored>('metaconn', conn.id, (c) => { c.id = conn.id; c.accounts = accounts; c.refreshedAt = new Date().toISOString(); delete c.error; }, () => ({}));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          errors.push(`${conn.label}: ${msg}`);
          await store.mutate<MetaConnStored>('metaconn', conn.id, (c) => { c.id = conn.id; c.error = msg.slice(0, 300); }, () => ({}));
        }
      }
      if (errors.length === conns.length) throw new AccessError(`Meta didn’t answer. ${errors.join(' ')}`, 502);
      return wait(await metaPublic());
    },
    async disconnectMeta(connectionId) {
      await admin();
      // Clients' links stay (and show as needing a connection), so results already pulled in are kept.
      await store.del('metaconn', connectionId || 'agency');
    },
    async linkMetaAccount(clientId, x) {
      await admin();
      if (!(await store.get('client', clientId))) throw new AccessError('Client not found.', 404);
      const conn = (await metaConns()).find((c) => c.id === x?.connectionId);
      const acct = conn?.accounts.find((a) => a.id === x?.accountId);
      if (!conn || !acct) throw new AccessError('That ad account isn’t on the Meta connection. Refresh the list and try again.', 400);
      const filter = String(x.filter ?? '').trim().slice(0, 80) || undefined;
      await saveLinks(clientId, (links, a) => {
        const i = links.findIndex((l) => l.accountId === acct.id);
        const prev = i >= 0 ? links[i] : undefined;
        // A new or changed filter re-pulls 90 days so older days match it.
        const next: MetaAdLink = { accountId: acct.id, connectionId: conn.id, accountName: acct.name, ...(filter ? { filter } : {}), ...(prev && prev.filter === filter && prev.connectionId === conn.id ? { lastSyncAt: prev.lastSyncAt } : {}) };
        if (i >= 0) links[i] = next; else links.push(next);
        if (!a.lastImportAt && links.length === 1) a.currency = acct.currency;
      });
      return wait(await metaPublic());
    },
    async unlinkMetaAccount(clientId, accountId) {
      await admin();
      await saveLinks(clientId, (links) => { const i = links.findIndex((l) => l.accountId === accountId); if (i >= 0) links.splice(i, 1); });
      return wait(await metaPublic());
    },
    async syncMetaAds(clientId) {
      const v = await access(clientId);
      const acct = await store.get<MetaAdsAccount>('metaads', clientId);
      // Clients can refresh their own numbers, but not more than every 15 minutes.
      if (!v.isAdmin && acct?.lastSyncAt && Date.now() - Date.parse(acct.lastSyncAt) < 15 * 60e3) return { rows: 0, from: '', to: '', skipped: true };
      return wait(await syncClientAds(clientId));
    },
    async clearMetaAds(clientId) {
      await admin();
      const old = await store.list<AdRow>('adrow', { clientId });
      for (let i = 0; i < old.length; i += 50) await Promise.all(old.slice(i, i + 50).map((r) => store.del('adrow', r.id)));
      await store.mutate<MetaAdsAccount>('metaads', clientId, (a) => { delete a.lastImportAt; delete a.lastImportName; delete a.lastImportRange; }, () => ({ clientId }));
    },
    async saveMetaAccount(clientId, x) {
      await admin();
      if (!(await store.get('client', clientId))) throw new AccessError('Client not found.', 404);
      const id = String(x?.adAccountId ?? '').trim().replace(/^act_/i, '');
      if (id && !/^\d{5,20}$/.test(id)) throw new AccessError('The ad account ID is the number in Ads Manager, e.g. 123456789012345.', 400);
      const prev = await store.get<MetaAdsAccount>('metaads', clientId);
      const account: MetaAdsAccount = { ...(prev ?? { clientId, currency: 'GBP', connected: false }), clientId, adAccountId: id || undefined };
      await store.put('metaads', clientId, account, { clientId });
      return wait(account);
    },
    async saveAdCampaign(clientId, x) {
      await admin();
      const name = String(x?.name ?? '').trim().slice(0, 200);
      if (!name) throw new AccessError('Give the campaign a name (as it appears in Ads Manager).', 400);
      const status = (Object.keys(AD_STATUS) as AdCampaign['status'][]).includes(x.status) ? x.status : 'active';
      const budget = Number(x.dailyBudget);
      if (x.funnelId) {
        const f = await store.get<Funnel>('funnel', x.funnelId);
        if (!f || f.clientId !== clientId) throw new AccessError('That funnel isn’t in this account.', 400);
      }
      const fields = {
        name, status, funnelId: x.funnelId || undefined, utm: String(x.utm ?? '').trim().slice(0, 120) || undefined,
        dailyBudget: isFinite(budget) && budget > 0 ? Math.round(budget * 100) / 100 : undefined,
        notes: String(x.notes ?? '').trim().slice(0, 2000) || undefined, updatedAt: new Date().toISOString(),
      };
      const all = await store.list<AdCampaign>('adcampaign', { clientId });
      const existing = (x.id && all.find((c) => c.id === x.id)) || all.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        const saved = await store.mutate<AdCampaign>('adcampaign', existing.id, (c) => Object.assign(c, fields), meta.adcampaign);
        return wait(saved!);
      }
      const c: AdCampaign = { id: services.newId(), clientId, createdAt: fields.updatedAt, ...fields };
      await store.put('adcampaign', c.id, c, meta.adcampaign(c));
      return wait(c);
    },
    async removeAdCampaign(id) {
      await admin();
      await store.del('adcampaign', id);
    },
    async removeFunnel(id) {
      await admin();
      await store.del('funnel', id);
    },
    async getFunnelStats(id, from, to) {
      const f = await store.get<Funnel>('funnel', id);
      if (!f) throw new AccessError('Funnel not found.', 404);
      await access(f.clientId);
      const today = new Date().toISOString().slice(0, 10);
      const end = cleanDay(to) ?? today;
      const [hits, leads] = await Promise.all([
        store.list<FunnelHit>('fhit', { clientId: f.id, limit: 100000 }),
        store.list<Lead>('lead', { clientId: f.clientId }),
      ]);
      // "all" runs from the funnel's first visit or sign-up (whichever came first), even before it was added here.
      let start = cleanDay(from) ?? new Date(Date.parse(`${end}T12:00:00Z`) - 29 * 864e5).toISOString().slice(0, 10);
      if (from === 'all') {
        const firsts = [f.createdAt, f.startsOn, ...hits.map((h) => h.t), ...leads.map((l) => signedUpAt(f, l))].filter((x): x is string => Boolean(x)).map((x) => x.slice(0, 10));
        start = firsts.reduce((a, b) => (b < a ? b : a), end);
      }
      if (start > end) throw new AccessError('The start date is after the end date.', 400);
      return wait(funnelStats(f, hits, leads, start, end), 300);
    },
    async findTasks(meetingId) {
      await admin();
      return wait(await tasksFromMeeting(store, services, meetingId, true), 600);
    },
  };
}
