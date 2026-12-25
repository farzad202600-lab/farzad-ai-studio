import handler from '../../netlify/functions/admin-grant-credits.mjs';

export function onRequest({ request }) {
  return handler(request);
}
