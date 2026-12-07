/**
 * File purpose: Supabase Edge Function that returns a preflight site brief (airspace, LAANC grid, restrictions, airports,
 * obstacles, weather, sun times and Kp index) for an address or coordinates.
 * Fallback/error behavior: requires a signed-in user; each data source fails independently and is reported as unavailable.
 * With a jobId or proposalId the brief is saved there (or a brief saved in the last few minutes is reused). Access is checked
 * with the user's own access (row-level security) and the write role with has_organization_role; the save itself uses the
 * service role, so members cannot store briefs that did not come from this function.
 * Known issues: no per-user rate limit yet; TFRs and NOTAMs are listed as manual checks, not queried.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildSiteBrief } from './lib/brief.ts';
import { parseSiteBriefRequest } from './lib/request.ts';
import { buildAndSaveSiteBrief } from './lib/snapshots.ts';
import { createSupabaseSnapshotStore } from './lib/supabase-store.ts';

const MAX_BODY_BYTES = 4096;
const DEFAULT_USER_AGENT = 'DroneSMS-SiteIntel/1.0';

function corsHeaders(request: Request) {
  const configuredAppUrl = Deno.env.get('PUBLIC_APP_URL');
  const configuredOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? configuredAppUrl ?? '')
    .split(',').map((value) => value.trim()).filter(Boolean).flatMap((value) => {
      try { return [new URL(value).origin]; } catch { return []; }
    });
  const origin = request.headers.get('Origin') ?? '';
  const allowedOrigin = configuredOrigins.includes(origin) ? origin : configuredOrigins[0] ?? '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

Deno.serve(async (request) => {
  const cors = corsHeaders(request);
  const headers = { ...cors, 'Cache-Control': 'no-store' };
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers });

  const correlationId = crypto.randomUUID();
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey) {
    console.error(JSON.stringify({ correlationId, event: 'site_intel_configuration_missing' }));
    return Response.json({ error: 'Site brief is temporarily unavailable.', correlationId }, { status: 503, headers });
  }

  // The gateway's JWT check also accepts the public anon key, so confirm a real signed-in user.
  const authorization = request.headers.get('Authorization') ?? '';
  if (!/^Bearer \S+$/.test(authorization)) {
    return Response.json({ error: 'Authentication is required.', correlationId }, { status: 401, headers });
  }
  // Requests made with this client run as the signed-in user, so row-level security applies to job and proposal lookups, reuse and the role check.
  const userClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });
  const { data: userData, error: userError } = await userClient.auth.getUser(authorization.slice('Bearer '.length));
  if (userError || !userData.user) {
    return Response.json({ error: 'Authentication is required.', correlationId }, { status: 401, headers });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
      return Response.json({ error: 'The request body is too large.', correlationId }, { status: 413, headers });
    }
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: 'A JSON request body is required.', correlationId }, { status: 400, headers });
  }

  const parsed = parseSiteBriefRequest(body, Date.now());
  if (!parsed.ok) return Response.json({ error: parsed.error, correlationId }, { status: 400, headers });

  const build = () => buildSiteBrief(parsed.value, {
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    userAgent: Deno.env.get('SITE_INTEL_USER_AGENT') || DEFAULT_USER_AGENT,
    // Logs name the source and the failure only; addresses and coordinates are not logged.
    onSourceError: (source, message) => console.error(JSON.stringify({ correlationId, event: 'site_intel_source_unavailable', source, message })),
  });

  const target = parsed.save.jobId ? { kind: 'job' as const, id: parsed.save.jobId }
    : parsed.save.proposalId ? { kind: 'proposal' as const, id: parsed.save.proposalId } : null;
  if (!target) {
    const result = await build();
    if (!result.ok) return Response.json({ error: result.error, correlationId }, { status: result.status, headers });
    return Response.json({ ...result.brief, snapshot: null, correlationId }, { headers });
  }

  const serviceClient = serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } }) : null;
  if (!serviceClient) console.error(JSON.stringify({ correlationId, event: 'site_intel_service_role_missing' }));
  const saved = await buildAndSaveSiteBrief(parsed.value, target, userData.user.id, parsed.save.refresh, {
    store: createSupabaseSnapshotStore(userClient, serviceClient),
    now: () => Date.now(),
    build,
    onError: (event, error) => console.error(JSON.stringify({ correlationId, event, message: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? 'unknown') })),
  });
  if (!saved.ok) return Response.json({ error: saved.error, correlationId }, { status: saved.status, headers });
  return Response.json({ ...saved.brief, snapshot: saved.snapshot, ...(saved.snapshotError ? { snapshotError: saved.snapshotError } : {}), correlationId }, { headers });
});
