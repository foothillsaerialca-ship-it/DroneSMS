import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  postIncidentSummary,
  normalizePostIncidentStates,
  postIncidentChecklistItems,
  postIncidentProgress,
  setPostIncidentAnswer,
} from './post-incident-checklist.ts';

const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261208040000_post_incident_checklist.sql', import.meta.url), 'utf8');

test('checklist keys match the database validator', () => {
  for (const item of postIncidentChecklistItems) assert.ok(migration.includes(`'${item.key}'`), item.key);
});

test('malformed stored values are treated as outstanding', () => {
  assert.deepEqual(normalizePostIncidentStates(null), {});
  assert.deepEqual(normalizePostIncidentStates(['done']), {});
  assert.deepEqual(normalizePostIncidentStates({ scene_made_safe: 'done', photos_taken: 'maybe', unknown: 'done' }), { scene_made_safe: 'done' });
});

test('progress counts done and not-applicable items', () => {
  let states = setPostIncidentAnswer({}, 'scene_made_safe', 'done');
  states = setPostIncidentAnswer(states, 'injured_people_cared_for', 'not_applicable');
  assert.deepEqual(postIncidentProgress(states), { addressed: 2, total: 8, complete: false });
  states = setPostIncidentAnswer(states, 'scene_made_safe', '');
  assert.equal(postIncidentProgress(states).addressed, 1);
  const all = Object.fromEntries(postIncidentChecklistItems.map((item) => [item.key, 'done']));
  assert.equal(postIncidentProgress(normalizePostIncidentStates(all)).complete, true);
});

test('postIncidentSummary names outstanding items for the packet', () => {
  assert.equal(postIncidentSummary(null), 'Post-incident checklist: 0 of 8 addressed; outstanding: Scene made safe, Injured people cared for, Site secured, Evidence preserved, Photos taken, Conditions recorded, Witnesses recorded, Notifications made.');
  const all = Object.fromEntries(['scene_made_safe', 'injured_people_cared_for', 'site_secured', 'evidence_preserved', 'photos_taken', 'conditions_recorded', 'witnesses_recorded', 'notifications_made'].map((key) => [key, 'done']));
  assert.equal(postIncidentSummary(all), 'Post-incident checklist: all 8 items addressed.');
  assert.equal(postIncidentSummary({ ...all, photos_taken: 'bogus' }), 'Post-incident checklist: 7 of 8 addressed; outstanding: Photos taken.');
});
