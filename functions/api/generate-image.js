import handler from '../../netlify/functions/generate-image.mjs';

export function onRequest({ request }) {
  return handler(request);
}
