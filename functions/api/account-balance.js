import handler from '../../netlify/functions/account-balance.mjs';

export function onRequest({ request }) {
  return handler(request);
}
