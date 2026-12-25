import handler from '../../netlify/functions/admin-set-user-status.mjs';

export function onRequest({ request }) {
  return handler(request);
}
