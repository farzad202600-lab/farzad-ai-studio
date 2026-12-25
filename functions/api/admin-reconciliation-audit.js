import handler from '../../netlify/functions/admin-reconciliation-audit.mjs';

export function onRequest({ request }) {
  return handler(request);
}
