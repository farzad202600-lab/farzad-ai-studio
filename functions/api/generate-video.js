import handler from '../../netlify/functions/generate-video.mjs';

export function onRequest({ request }) {
  return handler(request);
}
