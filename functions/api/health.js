import handler from '../../netlify/functions/health.mjs';

export function onRequest({ request }) {
  return handler(request);
}
