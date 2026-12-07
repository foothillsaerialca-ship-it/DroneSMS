/**
 * File purpose: Verifies how site briefs are saved to a job or a proposal and reused, using an in-memory stand-in for the database.
 * Fallback/error behavior: deterministic; the brief itself is replayed from recorded public-data responses.
 * Known issues: database permissions are tested separately in supabase/tests/site_intel_snapshots_test.sql.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSiteBrief, type BriefResult } from '../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../supabase/functions/site-intel/lib/request.ts';
import {
  buildAndSaveSiteBrief, READ_ONLY_MESSAGE, REUSE_WINDOW_MINUTES, requestKey, type SaveTarget, type SnapshotRow, type SnapshotStore, type StoredSnapshot
} from '../../../../supabase/functions/site-intel/lib/snapshots.ts';
import type { SiteBriefRequest } from '../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../test/site-intel-replay.ts';

const fixture = loadSiteIntelFixture('sacramento-class-d');
const NOW = Date.parse(fixture.recordedAt);
const JOB = { id: '31000000-0000-0000-0000-000000000001', organizationId: '21000000-0000-0000-0000-000000000001' };
const USER = '11000000-0000-0000-0000-000000000001';
const JOB_TARGET = { kind: 'job' as const, id: JOB.id };
const PROPOSAL = { id: '42000000-0000-0000-0000-000000000001', organizationId: JOB.organizationId, convertedJobId: null as string | null };

function request(body: Record<string, unknown> = fixture.request): SiteBriefRequest {
  const parsed = parseSiteBriefRequest(body, NOW);
  assert.ok(parsed.ok);
  return parsed.value;
}

/** In-memory store that records what the function asked for and saved. */
function memoryStore(options: {
  job?: typeof JOB | null; proposal?: typeof PROPOSAL | null; saved?: StoredSnapshot & { requestKey: string }; failSave?: unknown; failFindJob?: boolean; failReuse?: boolean;
  canSave?: boolean; failCanSave?: boolean;
} = {}) {
  const rows: SnapshotRow[] = [];
  const reuseQueries: Array<{ target: SaveTarget; requestKey: string; sinceIso: string }> = [];
  const store: SnapshotStore = {
    async findOwner(target) {
      if (options.failFindJob) throw new Error('connection lost');
      if (target.kind === 'proposal') {
        const proposal = options.proposal === undefined ? PROPOSAL : options.proposal;
        return proposal && proposal.id === target.id ? { organizationId: proposal.organizationId, jobId: proposal.convertedJobId, proposalId: proposal.id } : null;
      }
      const job = options.job === undefined ? JOB : options.job;
      return job && job.id === target.id ? { organizationId: job.organizationId, jobId: job.id, proposalId: null } : null;
    },
    async findReusable(target, key, sinceIso) {
      reuseQueries.push({ target, requestKey: key, sinceIso });
      if (options.failReuse) throw new Error('timeout');
      const saved = options.saved;
      return saved && saved.requestKey === key && saved.createdAt >= sinceIso ? saved : null;
    },
    async canSave(organizationId) {
      if (options.failCanSave) throw new Error('rpc failed');
      return organizationId === JOB.organizationId && options.canSave !== false;
    },
    async save(row) {
      if (options.failSave) throw options.failSave;
      rows.push(row);
      return { id: '41000000-0000-0000-0000-00000000000' + rows.length, createdAt: new Date(NOW).toISOString() };
    }
  };
  return { store, rows, reuseQueries };
}

function builder() {
  let calls = 0;
  const build = async (): Promise<BriefResult> => {
    calls += 1;
    return buildSiteBrief(request(), { fetch: replayFetch(fixture).fetch, now: () => NOW, userAgent: 'test' });
  };
  return { build, calls: () => calls };
}

test('a new brief is built and saved to the job with its key facts in their own columns', async () => {
  const { store, rows } = memoryStore();
  const { build, calls } = builder();
  const result = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store, now: () => NOW, build });
  assert.ok(result.ok);
  assert.equal(calls(), 1);
  assert.deepEqual(result.snapshot, { id: '41000000-0000-0000-0000-000000000001', createdAt: new Date(NOW).toISOString(), reused: false });
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.organization_id, JOB.organizationId);
  assert.equal(row.job_id, JOB.id);
  assert.equal(row.proposal_id, null);
  assert.equal(row.authorization_status, 'laanc_likely');
  assert.equal(row.planning_date, '2026-12-04');
  assert.equal(row.time_zone, 'America/Los_Angeles');
  assert.equal(row.obstacle_radius_nm, 1);
  assert.equal(row.brief_version, 1);
  assert.equal(row.request_key, requestKey(request()));
  assert.equal(row.brief, result.brief);
  assert.equal(row.created_by_user_id, USER, 'the server records who requested the brief');
  assert.ok(!('created_at' in row), 'the database sets the save time');
});

test('a brief for a proposal is saved to the proposal, and also to its job once it has been converted', async () => {
  const target = { kind: 'proposal' as const, id: PROPOSAL.id };
  const draft = memoryStore();
  const saved = await buildAndSaveSiteBrief(request(), target, USER, false, { store: draft.store, now: () => NOW, build: builder().build });
  assert.ok(saved.ok && saved.snapshot);
  assert.equal(draft.rows[0].proposal_id, PROPOSAL.id);
  assert.equal(draft.rows[0].job_id, null);
  assert.deepEqual(draft.reuseQueries[0].target, target, 'reuse looks only at the proposal\'s own briefs');

  const converted = memoryStore({ proposal: { ...PROPOSAL, convertedJobId: JOB.id } });
  await buildAndSaveSiteBrief(request(), target, USER, false, { store: converted.store, now: () => NOW, build: builder().build });
  assert.equal(converted.rows[0].proposal_id, PROPOSAL.id);
  assert.equal(converted.rows[0].job_id, JOB.id);

  const missing = memoryStore({ proposal: null });
  const counter = builder();
  const result = await buildAndSaveSiteBrief(request(), target, USER, false, { store: missing.store, now: () => NOW, build: counter.build });
  assert.deepEqual(result, { ok: false, status: 404, error: 'Proposal not found, or you do not have access to it.' });
  assert.equal(counter.calls(), 0);

  const readOnly = memoryStore({ canSave: false });
  const blocked = await buildAndSaveSiteBrief(request(), target, USER, false, { store: readOnly.store, now: () => NOW, build: builder().build });
  assert.ok(blocked.ok && blocked.snapshot === null && blocked.snapshotError === READ_ONLY_MESSAGE);
});

test('a repeat request within the reuse window returns the saved brief without fetching again', async () => {
  const first = memoryStore();
  const { build } = builder();
  const original = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: first.store, now: () => NOW, build });
  assert.ok(original.ok && original.snapshot);

  const later = NOW + 5 * 60000;
  const second = memoryStore({ saved: { id: original.snapshot.id, createdAt: original.snapshot.createdAt, brief: original.brief, requestKey: requestKey(request()) } });
  const counter = builder();
  const repeat = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: second.store, now: () => later, build: counter.build });
  assert.ok(repeat.ok);
  assert.equal(counter.calls(), 0, 'no sources were queried');
  assert.equal(repeat.snapshot?.reused, true);
  assert.equal(repeat.snapshot?.id, original.snapshot.id);
  assert.equal(second.rows.length, 0, 'nothing new was saved');
  assert.equal(second.reuseQueries[0].sinceIso, new Date(later - REUSE_WINDOW_MINUTES * 60000).toISOString());
});

test('refresh, a different request or an older brief all build a new brief', async () => {
  const savedBrief = await builder().build();
  assert.ok(savedBrief.ok);
  const saved = { id: 'saved', createdAt: new Date(NOW).toISOString(), brief: savedBrief.brief, requestKey: requestKey(request()) };

  for (const [label, body, refresh, now] of [
    ['refresh', fixture.request, true, NOW + 60000],
    ['different radius', { ...fixture.request, obstacleRadiusNm: 2 }, false, NOW + 60000],
    ['older than the window', fixture.request, false, NOW + (REUSE_WINDOW_MINUTES + 1) * 60000]
  ] as const) {
    const { store, rows } = memoryStore({ saved });
    const counter = builder();
    const result = await buildAndSaveSiteBrief(request(body), JOB_TARGET, USER, refresh, { store, now: () => now, build: counter.build });
    assert.ok(result.ok, label);
    assert.equal(counter.calls(), 1, `${label}: built a new brief`);
    assert.equal(result.snapshot?.reused, false, label);
    assert.equal(rows.length, 1, label);
  }
});

test('a saved brief with a future save time is never reused', async () => {
  const built = await builder().build();
  assert.ok(built.ok);
  const futureDated = { id: 'future', createdAt: '2099-01-01T00:00:00.000Z', brief: built.brief, requestKey: requestKey(request({ ...fixture.request, date: '2026-12-05' })) };
  const { store } = memoryStore({ saved: futureDated });
  const counter = builder();
  const result = await buildAndSaveSiteBrief(request({ ...fixture.request, date: '2026-12-05' }), JOB_TARGET, USER, false, { store, now: () => NOW, build: counter.build });
  assert.ok(result.ok);
  assert.equal(counter.calls(), 1);
  assert.equal(result.snapshot?.reused, false);
});

test('without a date, a brief from the previous day at the site is not reused', async () => {
  const built = await builder().build();
  assert.ok(built.ok);
  const yesterday = { ...built.brief, planningDate: '2026-12-03' };
  const { store } = memoryStore({ saved: { id: 'old', createdAt: new Date(NOW).toISOString(), brief: yesterday, requestKey: requestKey(request()) } });
  const counter = builder();
  const result = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store, now: () => NOW + 60000, build: counter.build });
  assert.ok(result.ok);
  assert.equal(counter.calls(), 1);
  assert.equal(result.snapshot?.reused, false);
});

test('an unknown or inaccessible job stops the request before any source is queried', async () => {
  const { store } = memoryStore({ job: null });
  const counter = builder();
  const result = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store, now: () => NOW, build: counter.build });
  assert.deepEqual(result, { ok: false, status: 404, error: 'Job not found, or you do not have access to it.' });
  assert.equal(counter.calls(), 0);

  const down = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: memoryStore({ failFindJob: true }).store, now: () => NOW, build: counter.build });
  assert.equal(!down.ok && down.status, 503);
});

test('a member without a write role gets the brief, but it is not saved', async () => {
  const readOnly = memoryStore({ canSave: false });
  const blocked = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: readOnly.store, now: () => NOW, build: builder().build });
  assert.ok(blocked.ok);
  assert.equal(blocked.snapshot, null);
  assert.equal(blocked.snapshotError, READ_ONLY_MESSAGE);
  assert.equal(blocked.brief.authorization.status, 'laanc_likely');
  assert.equal(readOnly.rows.length, 0, 'the server did not save on their behalf');

  const unknown = memoryStore({ failCanSave: true });
  const unchecked = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: unknown.store, now: () => NOW, build: builder().build });
  assert.ok(unchecked.ok);
  assert.equal(unchecked.snapshotError, 'The brief could not be saved to this job.');
  assert.equal(unknown.rows.length, 0, 'an unverified role is never saved');
});

test('a failed save still returns the brief without internal details', async () => {
  const errors: string[] = [];
  const other = memoryStore({ failSave: new Error('duplicate key value violates unique constraint "secret_internal_name"') });
  const failed = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store: other.store, now: () => NOW, build: builder().build, onError: (event) => errors.push(event) });
  assert.ok(failed.ok);
  assert.equal(failed.snapshotError, 'The brief could not be saved to this job.', 'internal database details are not shown');
  assert.deepEqual(errors, ['site_intel_save_failed']);
});

test('a failed reuse lookup falls back to building a fresh brief', async () => {
  const { store, rows } = memoryStore({ failReuse: true });
  const counter = builder();
  const result = await buildAndSaveSiteBrief(request(), JOB_TARGET, USER, false, { store, now: () => NOW, build: counter.build });
  assert.ok(result.ok);
  assert.equal(counter.calls(), 1);
  assert.equal(rows.length, 1);
});

test('request keys identify the location, date and radius, ignoring letter case in addresses', () => {
  assert.equal(requestKey(request({ latitude: 38.5781625, longitude: -121.4995551 })), 'v1|coords:38.57816,-121.49956|date:today|r:1');
  assert.equal(requestKey(request({ address: '650 Capitol Mall, Sacramento CA', date: '2026-12-10', obstacleRadiusNm: 0.5 })), 'v1|address:650 capitol mall, sacramento ca|date:2026-12-10|r:0.5');
  assert.equal(requestKey(request({ address: '650 CAPITOL MALL, SACRAMENTO CA' })), requestKey(request({ address: '650 capitol mall, sacramento ca' })));
});
