import handler from '../../netlify/functions/admin-resolve-operation.mjs';

export function onRequest({ request }) {
  return handler(request);
}
