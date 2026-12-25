export function serve(req, assets) {
  const path = new URL(req.url).pathname;
  const key = path === '/' ? '/index.html' : path;
  if (key === '/_redirects' || !Object.hasOwn(assets, key)) return null;
  const types = {
    html: 'text/html; charset=utf-8',
    css: 'text/css',
    js: 'text/javascript',
    jpg: 'image/jpeg',
    svg: 'image/svg+xml',
  };
  return new Response(assets[key], {
    headers: {
      'content-type': types[key.split('.').at(-1)],
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
