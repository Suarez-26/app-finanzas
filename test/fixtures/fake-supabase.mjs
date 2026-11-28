// Supabase simulado para pruebas: PostgREST (tabla finanzas_state con versión) y Auth (contraseña, renovación,
// cierre de sesión y JWKS con tokens ES256). Sirve como función `request` (sin red) o como servidor HTTP local.
import crypto from 'node:crypto';
import http from 'node:http';
import { once } from 'node:events';

export function createFakeSupabase({ ownerId = '11111111-2222-4333-8444-555555555555', email = 'propietaria@example.com', password = 'clave segura',
  serviceKey = 'sb_secret_prueba', anonKey = 'sb_publishable_prueba', origin = 'https://demo.supabase.co', accessTtl = 3600 } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = 'clave-1';
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };
  const state = { row: null, refresh: new Map(), calls: { refresh: 0, logout: 0 }, now: () => Date.now(), origin };

  const sign = (payload, { alg = 'ES256', secret } = {}) => {
    const header = Buffer.from(JSON.stringify({ alg, kid, typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const data = `${header}.${body}`;
    const signature = alg === 'HS256'
      ? crypto.createHmac('sha256', secret).update(data).digest()
      : crypto.sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return `${data}.${signature.toString('base64url')}`;
  };
  const accessFor = (sub, ttl = accessTtl) => sign({ sub, aud: 'authenticated', iss: `${state.origin}/auth/v1`, role: 'authenticated',
    iat: Math.floor(state.now() / 1000), exp: Math.floor(state.now() / 1000) + ttl });
  const session = (userId) => {
    const refreshToken = crypto.randomBytes(12).toString('hex');
    state.refresh.set(refreshToken, userId);
    return { access_token: accessFor(userId), refresh_token: refreshToken, expires_in: accessTtl, user: { id: userId } };
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  async function request(target, options = {}) {
    const url = new URL(target);
    const headers = Object.fromEntries(Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = options.body ? JSON.parse(options.body) : null;
    const method = options.method || 'GET';
    if (url.pathname === '/auth/v1/.well-known/jwks.json') return json({ keys: [jwk] });
    if (url.pathname.startsWith('/auth/v1/')) {
      if (headers.apikey !== anonKey) return json({ message: 'Invalid API key' }, 401);
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
        if (body.email !== email || body.password !== password) return json({ error_code: 'invalid_credentials' }, 400);
        return json(session(ownerId));
      }
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
        state.calls.refresh++;
        const userId = state.refresh.get(body.refresh_token);
        if (!userId) return json({ error_code: 'refresh_token_not_found' }, 400);
        state.refresh.delete(body.refresh_token); // rotación: cada refresh token sirve una sola vez
        return json(session(userId));
      }
      if (url.pathname === '/auth/v1/logout') {
        state.calls.logout++;
        state.refresh.clear();
        return new Response(null, { status: 204 });
      }
      return json({ message: 'no encontrado' }, 404);
    }
    if (url.pathname === '/rest/v1/finanzas_state') {
      if (headers.apikey !== serviceKey) return json({ message: 'Invalid API key' }, 401);
      const selected = (row) => {
        const fields = (url.searchParams.get('select') || 'id,schema,payload,version').split(',');
        return Object.fromEntries(fields.map((field) => [field, row[field]]));
      };
      const matches = () => state.row && url.searchParams.get('id') === 'eq.' + state.row.id
        && (!url.searchParams.has('version') || url.searchParams.get('version') === 'eq.' + state.row.version);
      if (method === 'GET') return json(matches() ? [selected(state.row)] : []);
      if (method === 'POST') {
        if (state.row) return json({ code: '23505', message: 'duplicate key' }, 409);
        state.row = structuredClone(body);
        return json([selected(state.row)], 201);
      }
      if (method === 'PATCH') {
        if (!matches()) return json([]);
        Object.assign(state.row, structuredClone(body));
        return json([selected(state.row)]);
      }
    }
    return json({ message: 'no encontrado' }, 404);
  }

  /** Lo mismo como servidor HTTP en 127.0.0.1, para arrancar server.js contra él. */
  async function listen() {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      const response = await request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers, body: body || undefined });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    state.origin = `http://127.0.0.1:${server.address().port}`;
    return { url: state.origin, close: () => new Promise((resolve) => server.close(resolve)) };
  }

  return { request, listen, state, sign, accessFor, ownerId, email, password, serviceKey, anonKey };
}
