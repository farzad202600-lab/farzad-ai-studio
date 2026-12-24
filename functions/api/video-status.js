import handler from '../../netlify/functions/video-status.mjs';

export function onRequest({ request }) {
  return handler(request);
}
