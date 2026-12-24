import handler from '../../netlify/functions/user-media-library.mjs';

export function onRequest({ request }) {
  return handler(request);
}
