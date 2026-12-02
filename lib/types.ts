import type { AnySpec, PreRegSpec } from './site/prereg';
import type { SiteSpec } from './site/spec';
import type { LeadPayments } from './stripe/types';
import type { LeadBooking } from './calendly/types';

export type SourceId = 'quiz' | 'magnet' | 'survey' | 'ads' | 'news' | 'prereg' | 'stripe' | 'calendly' | 'acuity';
export type StageId = 'new' | 'nurture' | 'call' | 'showed' | 'purchased' | 'lost';
export type Device = 'desktop' | 'mobile';
/** draft = generated from onboarding and only visible to the REPS team. */
export type SiteStatus = 'draft' | 'building' | 'review' | 'changes' | 'approved';

export interface Client {
  id: string;
  slug: string;
  name: string;
  /** Optional overrides for the KPI captions. Computed from the data when absent. */
  growthNote?: string;
  revenueNote?: string;
}

export interface LeadEvent {
  id: string;
  label: string;
  /** Where it happened: Website, Calendly, Stripe, MailerLite, or a person's name. */
  source: string;
  at?: string; // ISO date
}

/** One form a lead filled in, and what they answered on it. */
export interface FormSubmission {
  /** The form's name, e.g. "Calorie calculator". */
  form: string;
  source: SourceId;
  page?: string;
  at: string;
  answers: [string, string][];
}

export interface Lead {
  id: string;
  clientId: string;
  name: string;
  email: string;
  phone?: string;
  source: SourceId;
  /** The form this lead came through, e.g. "Homepage form". Shown on the card and
      used for the source filter, so a client sees their own forms rather than the
      generic source names. Falls back to the source label when absent. */
  form?: string;
  stage: StageId;
  page?: string;
  utm?: string;
  firstSeen: string; // ISO date
  value: number; // GBP
  attended?: boolean | null;
  /** Short status on the card, e.g. "Thu 2:00pm" or "£997". Falls back to time since first seen. */
  headline?: string;
  /** One line under the card, e.g. "Calendly · Discovery Call". */
  detail?: string;
  mailerlite?: string;
  calendly?: string;
  /** Their latest Calendly booking. */
  booking?: LeadBooking;
  stripe?: string;
  /** Money and subscription details from the client's Stripe. */
  payments?: LeadPayments;
  answersTitle?: string;
  /** The latest answers (any form). Kept for older leads; the panel uses `submissions`. */
  answers: [string, string][];
  /** Answers per form, newest first: one entry per form, replaced when they fill it in again. */
  submissions?: FormSubmission[];
  events: LeadEvent[]; // newest first
  notes?: string;
}

/** Where a comment pin sits: an element in the preview plus a fractional offset inside it. */
export interface PinAnchor {
  /** CSS selector inside the preview, with an optional index when several match. */
  sel?: string;
  n?: number;
  /** Or: index of the element among the preview's descendants (used for mock pages). */
  i?: number;
  fx: number;
  fy: number;
}

/** What a pin points at, captured when the comment is left. Gives Claude context for amends. */
export interface CommentTarget {
  section: string; // e.g. "Hero", "Pricing"
  text: string; // the words (or image label) under the pin
}

export interface SiteComment {
  id: string;
  pageId: string;
  author: string;
  role: 'client' | 'agency';
  device?: Device;
  anchor: PinAnchor;
  text: string;
  resolved: boolean;
  createdAt: string; // ISO date
  target?: CommentTarget;
  /** Set when the REPS team closes a change request from Approvals. */
  outcome?: 'done' | 'declined';
  /** Why it was declined, shown to the client. */
  outcomeNote?: string;
  closedAt?: string;
}

/** One edit made to a site when amending it from comments. */
export interface SiteChange {
  path: string; // e.g. "hero.headline.bold"
  label: string; // e.g. "Hero headline"
  before: string;
  after: string;
  commentId?: string;
}

/** A comment the automatic amend could not handle (e.g. a new photo is needed). */
export interface UnresolvedComment {
  commentId: string;
  text: string;
  reason: string;
}

/** Example-only page drawn in code. Live sites use screenshots (kind: 'shot'). */
export type MockPage =
  | { type: 'home' }
  | { type: 'quiz'; title: string; step: string; q: string; opts: string[] }
  | { type: 'survey'; title: string; fields: string[] }
  | { type: 'magnet'; title: string; p: string; cover: string };

export interface MockBrand {
  name: string;
  accent: string;
  ink: string;
  bg: string;
  font: string;
  cta: string;
  eyebrow: string;
  h1: string;
  p: string;
  cards: [string, string][];
  quote: string;
  who: string;
}

export interface SitePage {
  id: string;
  key: string;
  name: string;
  path: string;
  /** shot = screenshots, mock = example page, template = generated from onboarding. */
  /** html = a real web page, pulled from the client's GitHub repo. */
  kind: 'shot' | 'mock' | 'template' | 'html';
  /** kind html: where the page's HTML is stored. */
  htmlUrl?: string;
  desktopUrl?: string;
  mobileUrl?: string;
  mock?: MockPage;
  /** The main site or the pre-registration page, both kind 'template'. */
  spec?: AnySpec;
}

export interface SiteVersion {
  id: string;
  version: string; // "v2"
  label: string; // "v2 · Shape Up direction"
  sentNote: string;
  pages: SitePage[];
  comments: SiteComment[];
  /** published = the client can see it. pending = waiting for REPS approval. rejected = discarded. */
  state?: 'published' | 'pending' | 'rejected';
  /** For amended versions: the version it was made from, what changed and what still needs a person. */
  basedOn?: string;
  createdAt?: string;
  amendedBy?: 'claude' | 'rules';
  /** Set when the version came from a push to the client's GitHub repo. */
  commit?: { sha: string; message: string; url: string };
  summary?: string;
  changes?: SiteChange[];
  unresolved?: UnresolvedComment[];
}

export interface Site {
  clientId: string;
  status: SiteStatus;
  statusNote: string;
  contact: string;
  domain: string;
  brand?: MockBrand;
  /** Where updates come from: a GitHub repo the site is saved to from Claude. */
  github?: SiteSource;
  /**
   * REPS only. Pages generated from the intake form and launch setup, saved as HTML for the
   * team to review in the "CRM - Website Designs" Claude Project before they're committed.
   */
  designs?: DesignFile[];
  /**
   * The lead forms found on the site's pages at the latest GitHub sync, e.g. "Homepage quiz"
   * and "Calorie calculator". They show as source filters on the Leads board before any
   * leads have come through them.
   */
  forms?: { name: string; page: string }[];
  /** REPS only. What the design files were generated from, so they can be redrawn in another look. */
  specs?: { home?: SiteSpec; prereg?: PreRegSpec };
  versions: SiteVersion[]; // newest first
}

/** One generated page, e.g. "Strong With Dani - Website Page.html". */
export interface DesignFile {
  key: 'home' | 'prereg';
  /** "Strong With Dani - Website Page" */
  name: string;
  /** "Strong With Dani - Website Page.html" */
  file: string;
  /** Stored copy, for downloading. */
  url: string;
  /** The file in the designs repo on GitHub, when that's set up. */
  repoUrl?: string;
  design?: string;
  savedAt: string;
  note: string;
}

export interface SiteSource {
  repo: string; // "repshealth/physique-x-site"
  branch: string; // "main"
  /** true = each update goes straight to the client; false = it waits in Approvals first. */
  autoPublish: boolean;
  /**
   * Where the site is live, e.g. "https://leanbodyacademy.co.uk". Used by "View website in
   * browser". Left empty, the repo's GitHub Pages address is used (https://<owner>.github.io/<repo>/).
   */
  liveUrl?: string;
  lastSha?: string;
  lastSync?: string;
  lastNote?: string;
}

export interface Viewer {
  name: string;
  email?: string;
  isAdmin: boolean;
}
