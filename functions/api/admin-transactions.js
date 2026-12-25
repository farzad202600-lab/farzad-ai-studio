import handler from '../../netlify/functions/admin-transactions.mjs';

export function onRequest({ request }) {
  return handler(request);
}
