import { applyCalendlyEvent, type CalendlyCtx } from '../calendly/apply';

/**
 * Acuity Scheduling bookings for the one client who uses Acuity (set by ACUITY_CLIENT).
 *
 * Acuity's webhooks only say what happened and to which appointment (action=scheduled&id=123…),
 * so the full appointment is fetched with the client's API key, turned into the same shape as a
 * Calendly booking, and run through the Calendly code. Leads therefore move exactly as they do for
 * Calendly clients: booked → Call booked, cancelled → Nurturing, no-show → Showed / No-show.
 *
 * https://developers.acuityscheduling.com/docs/webhooks
 */

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Acuity signs each webhook: base64 HMAC-SHA256 of the raw body, keyed with the API key. */
export async function verifyAcuitySignature(apiKey: string, header: string | null, body: string) {
  if (!apiKey || !header) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(apiKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const want = btoa(String.fromCharCode(...mac));
  const got = header.trim();
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** Fetches one appointment from Acuity with the account's user ID and API key. */
export async function fetchAcuityAppointment(userId: string, apiKey: string, id: string, fetcher: typeof fetch = fetch): Promise<Obj> {
  const res = await fetcher(`https://acuityscheduling.com/api/v1/appointments/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Basic ${btoa(`${userId}:${apiKey}`)}`, Accept: 'application/json' },
  });
  const data = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) throw new Error(`Acuity ${res.status}: ${str(data.message) || str(data.error) || 'request failed'}`);
  return data;
}

/** "2026-12-03T14:00:00+0000" → "2026-12-03T14:00:00+00:00", which every JS engine parses. */
export const isoFromAcuity = (s: string) => s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');

/** Intake form answers as question/answer pairs, skipping blanks. */
function answers(appt: Obj) {
  const forms = Array.isArray(appt.forms) ? (appt.forms as Obj[]) : [];
  return forms.flatMap((f) => (Array.isArray(f.values) ? (f.values as Obj[]) : []))
    .map((v) => ({ question: str(v.name), answer: str(v.value) }))
    .filter((x) => x.question && x.answer);
}

/** Turns an Acuity appointment into the invitee and event Calendly would send. */
export function toCalendlyShape(appt: Obj) {
  const uri = `acuity:appointment:${str(appt.id)}`;
  const name = [str(appt.firstName), str(appt.lastName)].filter(Boolean).join(' ');
  const invitee: Obj = {
    uri, email: str(appt.email), name, text_reminder_number: str(appt.phone),
    created_at: appt.datetimeCreated ? isoFromAcuity(str(appt.datetimeCreated)) : undefined,
    questions_and_answers: answers(appt),
    cancellation: appt.canceled ? { reason: '' } : undefined,
  };
  const scheduledEvent: Obj = { uri, name: str(appt.type) || 'Call', start_time: isoFromAcuity(str(appt.datetime)), event_type: '' };
  return { invitee, scheduledEvent };
}

/**
 * Applies one Acuity webhook. `action` is scheduled, rescheduled, canceled or changed.
 * Returns a short note of what happened.
 */
export async function applyAcuityAppointment(c: CalendlyCtx, action: string, appt: Obj): Promise<string> {
  const { invitee, scheduledEvent } = toCalendlyShape(appt);
  const run = (event: string, payload: Obj) => applyCalendlyEvent(c, { event, payload });
  if (action === 'canceled' || appt.canceled) return run('invitee.canceled', { ...invitee, scheduled_event: scheduledEvent });
  if (action === 'scheduled' || action === 'rescheduled') return run('invitee.created', { ...invitee, scheduled_event: scheduledEvent });
  if (action === 'changed') {
    // A "changed" update can be details being edited or a no-show being marked; either way the
    // booking is re-applied, and the Calendly code moves no-shows to Showed / No-show.
    return run('invitee.created', { ...invitee, no_show: appt.noShow === true, scheduled_event: scheduledEvent });
  }
  return `${action || 'Unknown update'} ignored.`;
}
