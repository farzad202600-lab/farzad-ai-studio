import handler from '../../netlify/functions/admin-users.mjs';

export function onRequest({ request }) {
  return handler(request);
}
