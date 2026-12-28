import { appIssueReportDeps } from '#src/server/app-context.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { mediaDownloadUrl } from '#src/server/services/issue-reports.ts';

/** BR-63: a reported issue's image or video, for signed-in users only: a short-lived R2 link. */
export async function GET(_request: Request, { params }: RouteContext<'/media/[...key]'>): Promise<Response> {
  await requireSession();
  const { key } = await params;
  const url = await mediaDownloadUrl(appIssueReportDeps(), key.join('/'));
  if (url === null) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  // A plain redirect, never cached: the signed URL expires in minutes.
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
