import handler from '../../netlify/functions/prepare-video-image-upload.mjs';

export function onRequest({ request }) {
  return handler(request);
}
