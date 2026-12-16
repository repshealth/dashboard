import type { CalendlyPublic } from '../calendly/types';
import type { StripePublic } from '../stripe/types';
import type { SiteDesign } from '../site/spec';
import type { LaunchDoc, LaunchSetup, OnboardingAnswers } from '../site/onboarding';
import type { Client, Lead, LeadEvent, Site, SiteComment, SiteSource, SiteVersion, StageId, Viewer } from '../types';
import type { EmailCampaign, EmailComment, LaunchEmail, MailerLitePublic, MailerLiteSettings, MailerLiteState, MailerLiteTemplate } from '../emails/types';
import type { Meeting, VoiceProfile } from '../meetings/types';
import type { Assignee, NewTask, Task, TaskPatch } from '../tasks/types';
import type { Funnel, FunnelInput, FunnelStats, FunnelCheck } from '../funnels/types';
import type { TrafficOverview, TrafficReport } from '../traffic/types';
import type { AdCampaign, AdCampaignInput, AdRowInput, AdsReport, MetaAdsAccount, MetaConnectionPublic, MetaOverview } from '../ads/types';

/** One onboarding form as submitted. */
export interface Submission {
  id: string;
  clientId: string | null;
  submittedAt: string; // ISO date
  answers: OnboardingAnswers;
}

export type NewComment = Omit<SiteComment, 'id' | 'createdAt'> & { clientId: string };
/** campaign = the campaign key when it isn't the client's launch emails (a follow-up flow). */
export type NewEmailComment = Omit<EmailComment, 'id' | 'createdAt'> & { clientId: string; versionId: string; campaign?: string };
export type LaunchSettings = Pick<EmailCampaign, 'launchDate' | 'websiteUrl' | 'discountCode'>;

/**
 * Everything the dashboard reads or writes goes through this interface.
 * `demo` serves the built-in example data; `live` calls the server, which keeps everything in Cloudflare D1.
 */
export interface LoginInfo {
  id: string;
  name: string;
  email: string;
  /** REPS agency login: every client account. */
  isAdmin: boolean;
  clientIds: string[];
  hasPassword: boolean;
  createdAt: string;
  lastSignIn?: string;
}
export interface LoginInput { id?: string; name: string; email: string; password?: string; clientIds: string[] }

export interface Backend {
  mode: 'demo' | 'live';
  /** Returns null when nobody is signed in (live mode only). Sign-in itself goes through /api/auth. */
  getViewer(): Promise<Viewer | null>;
  /** Email and password sign-in. Live mode sets the session cookie through /api/auth/login. */
  signIn(email: string, password: string): Promise<Viewer>;
  signOut(): Promise<void>;
  /** Admin: everyone who can sign in, and which client accounts they can open. */
  /** The dashboard's public address (APP_URL in Cloudflare), or null when it isn't set (REPS only). */
  getAppUrl(): Promise<string | null>;
  listLogins(): Promise<LoginInfo[]>;
  /** Admin: adds or updates a login. A password is needed for a new login; for an existing one it resets it. */
  saveLogin(x: LoginInput): Promise<LoginInfo>;
  removeLogin(id: string): Promise<void>;
  /** Admin: a client's Stripe connection (never the secrets). */
  getStripe(clientId: string): Promise<StripePublic | null>;
  /** Admin: saves the webhook signing secret and, optionally, a read-only key. Empty keeps the saved one. */
  saveStripe(clientId: string, x: { signingSecret?: string; apiKey?: string; disconnect?: boolean }): Promise<StripePublic | null>;
  /** Admin: imports past payments with the read-only key. */
  importStripe(clientId: string): Promise<{ charges: number; customers: number; note: string }>;
  /** A client's Calendly connection (REPS only). The token itself is never returned. */
  getCalendly(clientId: string): Promise<CalendlyPublic | null>;
  /** Connects with a token (and sets up booking updates), changes which call types count, or disconnects. */
  saveCalendly(clientId: string, x: { token?: string; only?: string[]; disconnect?: boolean }): Promise<CalendlyPublic | null>;
  /** Pulls in bookings from the last 60 days and coming up. */
  importCalendly(clientId: string): Promise<{ booked: number; note: string }>;
  listClients(): Promise<Client[]>;
  listLeads(clientId: string): Promise<Lead[]>;
  moveLead(lead: Lead, stage: StageId, by: string): Promise<LeadEvent>;
  saveNotes(leadId: string, notes: string): Promise<void>;
  /** Delete a lead for good (e.g. a test sign-up). */
  deleteLead(leadId: string): Promise<void>;
  getSite(clientId: string): Promise<Site | null>;
  addComment(c: NewComment): Promise<SiteComment>;
  setCommentResolved(clientId: string, commentId: string, resolved: boolean): Promise<void>;
  /** The client approves the design: every open comment on it is closed. */
  approveSite(clientId: string, versionId: string, by: string): Promise<void>;
  /** Creates the client account and a draft website from onboarding answers. */
  submitOnboarding(answers: OnboardingAnswers): Promise<{ clientId: string; slug: string; copyBy: 'claude' | 'template' }>;
  /** Moves a draft site to review and sends the client their login. */
  sendSiteToClient(clientId: string): Promise<void>;

  /* Agency (REPS admins) */
  /** Every lead across every client. */
  listAllLeads(): Promise<Lead[]>;
  /** Every client's website, including amended versions waiting for approval. */
  listSites(): Promise<Site[]>;
  /**
   * Client asks for changes. Marks the site, and for generated sites makes a revised version
   * from the open comments, waiting for REPS approval.
   */
  requestChanges(clientId: string, versionId: string, by: string): Promise<{ open: number; pending: SiteVersion | null }>;
  /** REPS connects the website to the GitHub repo it's saved to from Claude. Empty repo disconnects. */
  saveSiteSource(clientId: string, src: Pick<SiteSource, 'repo' | 'branch' | 'autoPublish' | 'liveUrl'>): Promise<void>;
  /** REPS checks GitHub for a newer version now (pushes also arrive on their own). */
  syncSite(clientId: string): Promise<{ added: boolean; note: string }>;
  /** Admin: redraw a generated site in another design. Drafts change in place; otherwise a pending version. */
  setSiteDesign(clientId: string, design: Exclude<SiteDesign, 'shapeup'>): Promise<{ pending: boolean; file?: boolean }>;
  /** REPS approves a revised version: the client can now see it and approve it. */
  approveVersion(clientId: string, versionId: string): Promise<void>;
  /** REPS discards a revised version; the request stays open for the team to handle. */
  rejectVersion(clientId: string, versionId: string, note: string): Promise<void>;
  /**
   * Admin: closes change requests on the client's current version as done or declined. When none
   * are left open, the site goes back to the client to review and drops out of Approvals.
   */
  closeComments(clientId: string, commentIds: string[], outcome: 'done' | 'declined', note?: string): Promise<{ open: number }>;
  /** Launch setups saved by the team (one per client). */
  listLaunchSetups(): Promise<LaunchDoc[]>;
  getLaunchSetup(clientId: string): Promise<LaunchDoc | null>;
  /** Saves the launch setup. With build, also updates the website, makes the pre-reg page and writes the emails. */
  saveLaunchSetup(clientId: string, setup: LaunchSetup, build: boolean): Promise<{ built: boolean; notes: string[] }>;
  /** Every onboarding form submitted, newest first. */
  listSubmissions(): Promise<Submission[]>;

  /* Launch emails and follow-up flows. Methods that take a key accept the client id (launch emails) or a flow key. */
  getEmails(key: string): Promise<EmailCampaign | null>;
  /** All of a client's email campaigns: launch emails first, then follow-up flows. */
  listEmails(clientId: string): Promise<EmailCampaign[]>;
  /** REPS marks a follow-up flow as live (or not) once the MailerLite automation is built. */
  markFlowLive(key: string, live: boolean): Promise<void>;
  /** Every client's launch emails, including revised versions waiting for approval (REPS). */
  listEmailCampaigns(): Promise<EmailCampaign[]>;
  addEmailComment(c: NewEmailComment): Promise<EmailComment>;
  setEmailCommentResolved(clientId: string, commentId: string, resolved: boolean): Promise<void>;
  /** REPS sends the draft emails to the client to review. */
  sendEmailsToClient(clientId: string): Promise<void>;
  /** Client asks for changes: a revised version is made from the comments for REPS to approve. */
  requestEmailChanges(clientId: string, versionId: string, by: string): Promise<{ open: number; pending: boolean }>;
  /** Client approves: the emails are created and scheduled in MailerLite. */
  approveEmails(clientId: string, versionId: string, by: string): Promise<MailerLiteState>;
  /** REPS retries scheduling in MailerLite, e.g. once MailerLite is connected. */
  scheduleEmails(clientId: string): Promise<MailerLiteState>;
  /** REPS approves a revised version, so the client sees it. */
  approveEmailVersion(clientId: string, versionId: string): Promise<void>;
  rejectEmailVersion(clientId: string, versionId: string, note: string): Promise<void>;
  /** REPS edits the emails by hand. */
  saveEmailEdits(clientId: string, emails: LaunchEmail[]): Promise<void>;
  /** Reword the emails from the Emails screen. Saves a new version straight away. */
  /** Save one email as a template in the client's MailerLite (REPS only). */
  saveEmailTemplate(key: string, emailId: string): Promise<MailerLiteTemplate>;
  saveEmailWording(key: string, versionId: string, emails: LaunchEmail[]): Promise<{ changed: number; version: string; reopened?: boolean }>;
  /** REPS changes the launch date, website link or code. Send times move with the launch date. */
  saveLaunchSettings(clientId: string, s: LaunchSettings): Promise<void>;
  /** A client's MailerLite details (REPS only). The API key itself is never returned. */
  getMailerLite(clientId: string): Promise<MailerLitePublic | null>;
  /** Leave apiKey empty to keep the saved key. */
  saveMailerLite(clientId: string, s: MailerLiteSettings): Promise<void>;
  /** REPS asks Claude to rewrite all 12 emails in the client's voice (from their calls). */
  rewriteEmails(clientId: string): Promise<void>;

  /* Meetings (Google Meet calls) */
  /** A client's calls (clients only get the ones not hidden), or every call when no client is given (REPS). */
  listMeetings(clientId?: string): Promise<Meeting[]>;
  /** REPS pastes in a transcript or Gemini notes by hand. */
  addMeeting(m: { clientId: string | null; title: string; date: string; text: string }): Promise<Meeting>;
  updateMeeting(id: string, patch: { clientId?: string | null; visibleToClient?: boolean }): Promise<void>;
  deleteMeeting(id: string): Promise<void>;
  getVoice(clientId: string): Promise<VoiceProfile | null>;
  /** Rebuilds the client's voice profile from all their calls. */
  refreshVoice(clientId: string): Promise<VoiceProfile>;
  saveVoice(v: VoiceProfile): Promise<void>;

  /* Tasks from calls */
  /** Every task (REPS), or one client's. Clients only get the tasks assigned to them. */
  /* Funnels: single campaign pages (launches, challenges, waitlists), apart from the main website */
  listFunnels(clientId: string): Promise<Funnel[]>;
  /** Adds a funnel, or updates one when x.id is set (REPS only). */
  saveFunnel(clientId: string, x: FunnelInput): Promise<Funnel>;
  removeFunnel(id: string): Promise<void>;
  /** Views, visitors, sign-ups, calls booked and purchases for a date range (YYYY-MM-DD, default the last 30 days). */
  getFunnelStats(id: string, from?: string, to?: string): Promise<FunnelStats>;
  checkFunnel(id: string): Promise<FunnelCheck>;
  /** Meta ads: results by campaign, ad set and ad, plus the leads they brought in. from may be 'all'. */
  /** Website traffic (every page) against opt-ins. from may be 'all'. */
  getSiteTraffic(clientId: string, from?: string, to?: string): Promise<TrafficReport>;
  /** REPS only: where a client's traffic numbers come from, and the agency's Google service account. */
  /** REPS only: every client's website numbers for a range and the range before it. */
  getTrafficOverview(from?: string, to?: string): Promise<TrafficOverview>;
  getTrafficSetup(clientId: string): Promise<{ source: 'code' | 'ga4'; ga4PropertyId?: string; serviceEmail?: string }>;
  saveGa4Key(json: string): Promise<{ serviceEmail: string }>;
  setTrafficSource(clientId: string, x: { source: 'code' | 'ga4'; propertyId?: string }): Promise<{ ok: true }>;
  getMetaAds(clientId: string, from?: string, to?: string): Promise<AdsReport>;
  importMetaAds(clientId: string, x: { rows: AdRowInput[]; currency?: string; fileName?: string }): Promise<{ rows: number; replaced: number; campaigns: number; from: string; to: string }>;
  clearMetaAds(clientId: string): Promise<void>;
  saveMetaAccount(clientId: string, x: { adAccountId?: string }): Promise<MetaAdsAccount>;
  saveAdCampaign(clientId: string, x: AdCampaignInput): Promise<AdCampaign>;
  removeAdCampaign(id: string): Promise<void>;
  /** The agency's Meta connections (REPS only). Tokens are never sent back. */
  getMetaConnection(): Promise<MetaConnectionPublic>;
  /** REPS only: every client's Meta ads for a range and the range before it. */
  getMetaOverview(from?: string, to?: string): Promise<MetaOverview>;
  /** Add a connection, or with id replace its token or rename it. */
  connectMeta(x: { token?: string; label?: string; id?: string }): Promise<MetaConnectionPublic>;
  refreshMetaAccounts(connectionId?: string): Promise<MetaConnectionPublic>;
  disconnectMeta(connectionId: string): Promise<void>;
  /** Link an ad account to a client (a client can have several). filter keeps only campaigns whose name contains it. */
  linkMetaAccount(clientId: string, x: { connectionId: string; accountId: string; filter?: string }): Promise<MetaConnectionPublic>;
  unlinkMetaAccount(clientId: string, accountId: string): Promise<MetaConnectionPublic>;
  /** Pull a linked client's latest results from Meta. */
  syncMetaAds(clientId: string): Promise<{ rows: number; from: string; to: string; skipped?: boolean; failed?: number }>;
  listTasks(clientId?: string): Promise<Task[]>;
  /** clientId may be empty for a client not on the dashboard yet, with their name in t.clientName. */
  addTask(clientId: string, t: NewTask): Promise<Task>;
  /** REPS can change anything; a client can only tick their own tasks done or not done. */
  updateTask(id: string, patch: TaskPatch): Promise<void>;
  /** Pulls tasks from a call again (e.g. one added before tasks existed). Returns how many were found. */
  findTasks(meetingId: string): Promise<number>;
}
