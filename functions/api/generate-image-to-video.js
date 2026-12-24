import handler from '../../netlify/functions/generate-image-to-video.mjs';

export function onRequest({ request }) {
  return handler(request);
}
