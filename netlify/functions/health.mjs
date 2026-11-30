const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};


export default async () => new Response(JSON.stringify({
  ok: true,
  service: 'farzad-ai-studio',
  // Keep `configured` backward-compatible for image-generation clients.
  configured: Boolean(process.env.OPENAI_API_KEY),
  openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
  falConfigured: Boolean(process.env.FAL_KEY),
  supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY),
  generationEnabled: process.env.STUDIO_GENERATION_ENABLED === 'true',
  videoGenerationEnabled: process.env.STUDIO_VIDEO_GENERATION_ENABLED === 'true',
  imageToVideoEnabled: process.env.STUDIO_IMAGE_TO_VIDEO_ENABLED === 'true',
  imageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare'
}), { status: 200, headers });
