// Deploy with --no-verify-jwt. Only a server-side scheduler secret can trigger cleanup.
Deno.serve(async (request) => {
  const secret = Deno.env.get('STUDIO_CLEANUP_CRON_SECRET');
  if (!secret || secret.length < 32 || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', {status:401});
  }
  if (request.method !== 'POST') return new Response('Method not allowed', {status:405});
  const base = Deno.env.get('SUPABASE_URL');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !service) return new Response('Artwork cleanup is not configured', {status:503});
  const headers = {apikey:service,authorization:`Bearer ${service}`,'content-type':'application/json'};
  async function rpc(name, args = {}) {
    const result = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method:'POST',headers,body:JSON.stringify(args),signal:AbortSignal.timeout(8000),
    });
    if (!result.ok) throw new Error('Cleanup queue unavailable');
    return result.json();
  }
  try {
    const jobs = await rpc('claim_studio_artwork_cleanup');
    if (!jobs.length) return Response.json({claimed:0,deleted:0});
    let error = null;
    try {
      const result = await fetch(`${base}/storage/v1/object/studio-artwork`, {
        method:'DELETE',headers,body:JSON.stringify({prefixes:jobs.map(job=>job.path)}),signal:AbortSignal.timeout(8000),
      });
      if (!result.ok) error = `Storage API returned HTTP ${result.status}.`;
    } catch { error = 'Storage API request failed.'; }
    const deleted = await rpc('finish_studio_artwork_cleanup', {p_lease:jobs[0].lease_id,p_error:error});
    return Response.json({claimed:jobs.length,deleted}, {status:!error && deleted===jobs.length?200:502});
  } catch { return new Response('Artwork cleanup will retry', {status:503}); }
});
