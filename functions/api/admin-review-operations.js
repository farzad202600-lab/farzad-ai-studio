import handler from '../../netlify/functions/admin-review-operations.mjs';

export function onRequest({ request }) {
  return handler(request);
}
