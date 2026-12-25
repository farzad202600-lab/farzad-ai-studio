import handler from '../../netlify/functions/admin-usage-summary.mjs';

export function onRequest({ request }) {
  return handler(request);
}
