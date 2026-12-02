import { context } from '@/lib/server/backend';
import { setting } from '@/lib/server/env';
import { calendlyCtx, type ClientRec } from '@/lib/backend/core';
import { applyAcuityAppointment, fetchAcuityAppointment, verifyAcuitySignature } from '@/lib/acuity/apply';
import type { CalendlySettings } from '@/lib/calendly/types';

/**
 * POST /api/acuity/<client-slug>  Acuity Scheduling webhook, for the one client on Acuity.
 *
 * Switched on with three Cloudflare settings (no screen in the dashboard, as only one client uses it):
 *   ACUITY_CLIENT   the client's slug, e.g. by-the-molecule
 *   ACUITY_USER_ID  from Acuity: Integrations, API (secret)
 *   ACUITY_API_KEY  from the same page (secret)
 *
 * In Acuity (Integrations, API, Webhooks) paste https://<dashboard>/api/acuity/<slug> for
 * "Appointment scheduled", "rescheduled", "canceled" and "changed". Each update is signed with the
 * API key; the appointment is then fetched and run through the same code as Calendly bookings.
 */
export async function POST(req: Request, { params }: { params: Promise<{ client: string }> }) {
  const body = await req.text();
  try {
    const { client: raw } = await params;
    const slug = decodeURIComponent(raw).toLowerCase();
    const userId = setting('ACUITY_USER_ID');
    const apiKey = setting('ACUITY_API_KEY');
    if (!userId || !apiKey || setting('ACUITY_CLIENT').toLowerCase() !== slug) {
      return Response.json({ ok: true, ignored: 'Acuity isn’t connected for this client.' });
    }
    if (!(await verifyAcuitySignature(apiKey, req.headers.get('x-acuity-signature'), body))) {
      return Response.json({ error: 'Bad signature.' }, { status: 400 });
    }
    const form = new URLSearchParams(body);
    const action = form.get('action') ?? '';
    const id = form.get('id') ?? '';
    if (!id) return Response.json({ ok: true, ignored: 'No appointment ID.' });

    const { store, services } = context(req);
    const client = await store.byKey<ClientRec>('client', slug);
    if (!client) return Response.json({ error: 'Unknown client.' }, { status: 404 });

    const appt = await fetchAcuityAppointment(userId, apiKey, id);
    // Acuity can send the same update more than once.
    const seenKey = `acuity-evt:${action}:${id}:${String(appt.datetime ?? '')}:${String(appt.canceled ?? '')}:${String(appt.noShow ?? '')}`;
    if (await store.get('setting', seenKey)) return Response.json({ ok: true, duplicate: true });

    const settings: CalendlySettings = {
      clientId: client.id, token: '', signingKey: '', userUri: '', orgUri: '', eventTypes: [], only: [],
      connectedAt: '', timezone: String(appt.timezone || 'Europe/London'),
    };
    const ctx = { ...calendlyCtx(store, services, client.id, settings), api: undefined, provider: { label: 'Acuity', source: 'acuity' as const } };
    const note = await applyAcuityAppointment(ctx, action, appt);
    await store.put('setting', seenKey, { at: new Date().toISOString() }, {});
    await store.put('setting', `acuity-last:${client.id}`, { at: new Date().toISOString(), note }, {});
    return Response.json({ ok: true, note });
  } catch (e) {
    console.error('Acuity webhook failed', e);
    // A 500 makes Acuity retry later.
    return Response.json({ error: 'Could not process the update.' }, { status: 500 });
  }
}
