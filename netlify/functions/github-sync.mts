// BR-56: every 10 minutes, ask the app to sync its projects with GitHub. Scheduled functions
// cannot be called by URL and stop after 30 seconds, so this only calls the app's protected
// route (src/app/api/github-sync/route.ts), which does the work.
export default async (): Promise<Response> => {
  const url = process.env['URL'];
  const secret = process.env['GITHUB_SYNC_SECRET'];
  if (url === undefined || secret === undefined) {
    return new Response('URL or GITHUB_SYNC_SECRET is not set.', { status: 500 });
  }
  const response = await fetch(`${url}/api/github-sync`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  return new Response(null, { status: response.status });
};

export const config = { schedule: '*/10 * * * *' };
