/**
 * File purpose: Implements the snapshot store for jobs and proposals: reads and permission checks use a client carrying the caller's access token,
 * and saves use a service-role client, because members cannot write briefs directly.
 * Fallback/error behavior: query errors are thrown to the caller; without a service-role client, saving fails.
 * Known issues: Deno-only (imports supabase-js from esm.sh); the store logic it serves is tested through lib/snapshots.ts.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SAVE_ROLES, type SnapshotStore, type StoredSnapshot } from './snapshots.ts';
import type { SiteBrief } from './types.ts';

function isSiteBrief(value: unknown): value is SiteBrief {
  return Boolean(value) && typeof value === 'object' && (value as { version?: unknown }).version === 1
    && typeof (value as { planningDate?: unknown }).planningDate === 'string' && typeof (value as { timeZone?: unknown }).timeZone === 'string';
}

export function createSupabaseSnapshotStore(client: SupabaseClient, serviceClient: SupabaseClient | null): SnapshotStore {
  return {
    async findOwner(target) {
      if (target.kind === 'job') {
        const { data, error } = await client.from('jobs').select('id, organization_id').eq('id', target.id).maybeSingle();
        if (error) throw error;
        return data ? { organizationId: String(data.organization_id), jobId: String(data.id), proposalId: null } : null;
      }
      // A proposal that has become a job saves its briefs to both, so the job sees them too.
      const { data, error } = await client.from('proposals').select('id, organization_id, converted_job_id')
        .eq('id', target.id).is('deleted_at', null).maybeSingle();
      if (error) throw error;
      return data ? { organizationId: String(data.organization_id), jobId: data.converted_job_id ? String(data.converted_job_id) : null, proposalId: String(data.id) } : null;
    },

    async findReusable(target, requestKey, sinceIso): Promise<StoredSnapshot | null> {
      const { data, error } = await client
        .from('site_intel_snapshots')
        .select('id, created_at, brief')
        .eq(target.kind === 'job' ? 'job_id' : 'proposal_id', target.id)
        .eq('request_key', requestKey)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data || !isSiteBrief(data.brief)) return null;
      return { id: String(data.id), createdAt: String(data.created_at), brief: data.brief };
    },

    async canSave(organizationId) {
      const { data, error } = await client.rpc('has_organization_role', { target_organization_id: organizationId, allowed_roles: [...SAVE_ROLES] });
      if (error) throw error;
      return data === true;
    },

    async save(row) {
      if (!serviceClient) throw new Error('The service role key is not configured.');
      // created_at is set by the database; created_by_user_id is the signed-in user, set by the caller.
      const { data, error } = await serviceClient.from('site_intel_snapshots').insert(row).select('id, created_at').single();
      if (error) throw error;
      return { id: String(data.id), createdAt: String(data.created_at) };
    }
  };
}
