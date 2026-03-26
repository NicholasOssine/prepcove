import { createServer } from 'node:http';

const port = Number(process.env.PREPCOVE_AUTH_PORT || 8787);
const production = process.env.NODE_ENV === 'production';
const configuredOrigin = process.env.PREPCOVE_ORIGIN || '';

function allowedOrigin(origin) {
  if (!origin) return true;
  if (configuredOrigin) return origin === configuredOrigin;
  try {
    const url = new URL(origin);
    return !production && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch { return false; }
}

function send(response, status, data, origin = '') {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(origin && allowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
  });
  response.end(body);
}

const server = createServer(async (request, response) => {
  const origin = String(request.headers.origin || '');
  if (!allowedOrigin(origin)) return send(response, 403, { message: 'Origin not allowed.' });
  if (request.method === 'OPTIONS') {
    response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, If-Match', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    return response.end();
  }
  try {
    return send(response, 404, { message: 'Not found.' }, origin);
  } catch (error) {
    const status = Number(error?.status) || 500;
    return send(response, status, { message: status === 500 ? 'The account service could not complete that request.' : error.message }, origin);
  }
});

server.listen(port, '127.0.0.1', () => console.log(`PrepCove account service listening on http://127.0.0.1:${port}`));

function shutdown() {
  server.closeAllConnections();
  server.close(() => { process.exit(0); });
  setTimeout(() => process.exit(0), 1_000).unref();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
