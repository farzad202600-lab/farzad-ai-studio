const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};

async function checkSupabase() {
  const url = (process.env.SUPABASE_URL || '').replace(/\\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const configured = Boolean(url && anonKey && serviceRoleKey);
  const result = {
    configured,
    reachable: false,
    mediaLibraryRpc: false,
    videoStorageBucket: false,
    reason: configured ? 'not_checked' : 'missing_server_environment'
  };
  if (!configured) return result;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const auth = await fetch(url + '/auth/v1/health', {
      headers: { apikey: anonKey, Accept: 'application/json' },
      signal: controller.signal
    });
    result.reachable = auth.ok;
    if (!auth.ok) {
      result.reason = 'supabase_auth_unreachable';
      return result;
    }

    const rpc = await fetch(url + '/rest/v1/rpc/studio_list_user_media', {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: 'Bearer ' + serviceRoleKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        p_user_id: '00000000-0000-0000-0000-000000000000',
        p_limit: 1,
        p_offset: 0
      }),
      signal: controller.signal
    });
    result.mediaLibraryRpc = rpc.ok;
    if (!rpc.ok) {
      result.reason = rpc.status === 404 ? 'media_library_migration_missing' : 'media_library_rpc_unavailable';
      return result;
    }

    const bucket = await fetch(url + '/storage/v1/bucket/studio-generated-videos', {
      headers: {
        apikey: serviceRoleKey,
        Authorization: 'Bearer ' + serviceRoleKey,
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    result.videoStorageBucket = bucket.ok;
    result.reason = bucket.ok ? 'ok' : (bucket.status === 404 ? 'video_storage_bucket_missing' : 'video_storage_unavailable');
    return result;
  } catch (error) {
    result.reason = error && error.name === 'AbortError' ? 'supabase_check_timeout' : 'supabase_network_error';
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export default async () => {
  const supabase = await checkSupabase();
  return new Response(JSON.stringify({
    ok: true,
    service: 'farzad-ai-studio',
    configured: Boolean(process.env.OPENAI_API_KEY),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
    falConfigured: Boolean(process.env.FAL_KEY),
    supabaseConfigured: supabase.configured,
    supabase,
    generationEnabled: process.env.STUDIO_GENERATION_ENABLED === 'true',
    videoGenerationEnabled: process.env.STUDIO_VIDEO_GENERATION_ENABLED === 'true',
    imageToVideoEnabled: process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED === 'true',
    imageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare'
  }), { status: 200, headers });
};
