import { timingSafeEqual } from 'node:crypto';
import { appSyncDeps } from '#src/server/app-context.ts';
import { env } from '#src/server/env.ts';
import { log } from '#src/server/log.ts';
import { syncProjects } from '#src/server/services/github-sync.ts';

/**
 * BR-56: the scheduled sync (netlify/functions/github-sync.mts) calls this with the shared
 * secret. Without GITHUB_SYNC_SECRET configured the route does not exist.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = env().GITHUB_SYNC_SECRET;
  if (secret === undefined) {
    return new Response(null, { status: 404 });
  }
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response(null, { status: 401 });
  }
  const results = await syncProjects(appSyncDeps());
  for (const result of results) {
    if (result.ok) {
      log('info', 'github_sync', { project: result.value.project, ...result.value.counts });
    } else {
      log('warn', 'github_sync_failed', { error: result.error.message });
    }
  }
  const projects = results.map((result) =>
    result.ok ? { ok: true, project: result.value.project, counts: result.value.counts } : { ok: false, error: result.error.message },
  );
  return Response.json({ projects }, { status: results.every((result) => result.ok) ? 200 : 502 });
}
