#!/usr/bin/env node
// A small local helper that lets the deck chat use your ChatGPT plan.
//
//   npm run chatgpt
//
// It follows OpenAI's "Sign in with ChatGPT" guide for locally run apps
// (developers.openai.com/siwc/token-sharing-open-source): it signs you in
// through your browser with a loopback callback on 127.0.0.1, keeps the tokens
// in a file in your home folder (never in the browser), refreshes them, and
// passes the chat's requests on to OpenAI's Responses API.
//
// Only pages served from this computer (localhost or 127.0.0.1, any port) may
// talk to it. Add other origins with CHATGPT_BRIDGE_ORIGINS=a,b.
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.CHATGPT_BRIDGE_PORT ?? 1455);
const HOST = '127.0.0.1';
const REDIRECT_URI = `http://${HOST}:${PORT}/auth/callback`;
const AUTH = 'https://auth.openai.com';
const AUTHORIZE_URL = `${AUTH}/api/accounts/authorize`;
const TOKEN_URL = `${AUTH}/api/accounts/oauth/token`;
const API = 'https://api.openai.com/v1';
const DYNAMIC_CLIENT = 'dynamic_agent_client';
const APP_NAME = 'Planeswalk';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const STORE_DIR = process.env.CHATGPT_BRIDGE_DIR ?? join(homedir(), '.planeswalk');
const STORE = join(STORE_DIR, 'chatgpt.json');

const EXTRA_ORIGINS = new Set((process.env.CHATGPT_BRIDGE_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const allowedOrigin = (o) => LOCAL_ORIGIN.test(o) || EXTRA_ORIGINS.has(o);

// --- Credential file ---------------------------------------------------------

/** @type {{ hostId: string, clientId?: string, idToken?: string, accessToken?: string, refreshToken?: string, expiresAt?: number, scopes?: string[], email?: string }} */
let store;

async function load() {
  try {
    store = JSON.parse(await readFile(STORE, 'utf8'));
  } catch {
    store = {};
  }
  // A per-install id, chosen once and kept (the guide requires it before the first sign-in).
  if (!store.hostId) {
    store.hostId = `urn:uuid:${randomUUID()}`;
    await save();
  }
}

async function save() {
  await mkdir(STORE_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${STORE}.${process.pid}.tmp`;
  // Written whole and then renamed, readable only by you.
  await writeFile(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  await rename(tmp, STORE);
}

const signedIn = () => !!store.refreshToken && !!store.clientId;

// --- Sign-in -----------------------------------------------------------------

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const random = () => b64url(randomBytes(32));

/** The sign-in in progress, if any. */
let pending = null;

function authorizeUrl() {
  const verifier = random();
  const returning = store.clientId && store.clientId !== DYNAMIC_CLIENT;
  pending = { state: random(), nonce: random(), verifier, clientId: returning ? store.clientId : DYNAMIC_CLIENT, startedAt: Date.now() };
  const q = new URLSearchParams({
    client_id: pending.clientId,
    ext_agent_host_id: store.hostId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    resource: API,
    state: pending.state,
    nonce: pending.nonce,
    code_challenge_method: 'S256',
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
  });
  if (!returning) q.set('agent_name_hint', APP_NAME);
  if (store.idToken) q.set('id_token_hint', store.idToken);
  return `${AUTHORIZE_URL}?${q}`;
}

function decodeJwt(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

async function tokenRequest(fields) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ ...fields, resource: API }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error_description ?? body.error ?? `token endpoint returned ${res.status}`);
    err.code = body.error;
    err.status = res.status;
    throw err;
  }
  return body;
}

function keepTokens(t, scopeFallback) {
  store.accessToken = t.access_token;
  if (t.refresh_token) store.refreshToken = t.refresh_token;
  if (t.id_token) store.idToken = t.id_token;
  store.expiresAt = Date.now() + (Number(t.expires_in) || 3600) * 1000;
  const scope = t.scope ?? scopeFallback;
  if (scope) store.scopes = String(scope).split(/[\s+]+/).filter(Boolean);
  const claims = t.id_token ? decodeJwt(t.id_token) : null;
  if (claims?.email) store.email = claims.email;
}

async function finishSignIn(params) {
  if (!pending || params.get('state') !== pending.state) throw new Error('This sign-in link is out of date. Start again from the app.');
  const p = pending;
  pending = null;
  if (params.get('error')) throw new Error(params.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : `Sign-in failed: ${params.get('error_description') ?? params.get('error')}`);
  const code = params.get('code');
  if (!code) throw new Error('The sign-in came back without a code.');

  // A first sign-in registers this app and the callback carries its new client id.
  const issued = params.get('client_id');
  let clientId = p.clientId;
  if (p.clientId === DYNAMIC_CLIENT) {
    if (!issued || issued === DYNAMIC_CLIENT) throw new Error('OpenAI did not return a client id for this app.');
    clientId = issued;
  } else if (issued && issued !== p.clientId) throw new Error('The sign-in came back for a different app registration.');

  const t = await tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: p.verifier, redirect_uri: REDIRECT_URI });

  // The tokens came straight from OpenAI over TLS; still check they are for us and this attempt.
  const claims = t.id_token ? decodeJwt(t.id_token) : null;
  if (claims) {
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.nonce !== p.nonce) throw new Error('The sign-in did not match this attempt (nonce). Try again.');
    if (!aud.includes(clientId)) throw new Error('The sign-in token is for a different app.');
    if (claims.iss && claims.iss.replace(/\/$/, '') !== AUTH) throw new Error('The sign-in token came from an unexpected issuer.');
  }
  store.clientId = clientId;
  keepTokens(t, params.get('scope'));
  await save();
  if (!store.scopes?.includes(PLAN_SCOPE)) throw new Error("Signed in, but ChatGPT didn't grant plan usage to this app.");
}

let refreshing = null;
const TERMINAL = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

/** A fresh access token, refreshing it first when it is about to expire. One refresh at a time: the refresh token rotates. */
async function accessToken({ force = false } = {}) {
  if (!signedIn()) return null;
  if (!force && store.accessToken && (store.expiresAt ?? 0) - Date.now() > 60_000) return store.accessToken;
  refreshing ??= (async () => {
    try {
      const t = await tokenRequest({ grant_type: 'refresh_token', client_id: store.clientId, refresh_token: store.refreshToken });
      keepTokens(t);
      await save();
    } catch (e) {
      if (TERMINAL.has(e.code)) {
        // The sign-in is over: forget the tokens, keep the app registration.
        delete store.accessToken;
        delete store.refreshToken;
        delete store.expiresAt;
        await save();
      }
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  await refreshing;
  return store.accessToken ?? null;
}

async function signOut() {
  if (store.refreshToken && store.clientId) {
    try {
      const disc = await (await fetch(`${AUTH}/.well-known/openid-configuration`)).json();
      if (disc.revocation_endpoint)
        await fetch(disc.revocation_endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: store.refreshToken, token_type_hint: 'refresh_token', client_id: store.clientId }),
        });
    } catch {
      /* offline: the tokens are still deleted here */
    }
  }
  for (const k of ['accessToken', 'refreshToken', 'expiresAt', 'idToken', 'scopes', 'email']) delete store[k];
  await save();
}

function openBrowser(url) {
  if (process.env.CHATGPT_BRIDGE_NO_BROWSER) return;
  const [cmd, args] = platform() === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : platform() === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
  } catch {
    /* the app shows the link too */
  }
}

// --- HTTP --------------------------------------------------------------------

function cors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true; // a local program, not a web page
  if (!allowedOrigin(origin)) {
    // Let the page read the refusal, so it can say why instead of "not running".
    res.setHeader('Access-Control-Allow-Origin', origin);
    console.warn(`Refused a request from ${origin}. Add it with CHATGPT_BRIDGE_ORIGINS if it's yours.`);
    return false;
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Planeswalk');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  // Chrome asks before a public page reaches a local address; this page is local, but say yes anyway.
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  return true;
}

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const page = (res, status, title, text) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222"><h1 style="font-size:20px">${esc(title)}</h1><p>${esc(text)}</p></body>`);
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function api(path, init, signal) {
  let token = await accessToken();
  if (!token) return null;
  const go = (t) => fetch(`${API}${path}`, { ...init, signal, headers: { ...init.headers, Authorization: `Bearer ${t}` } });
  let res = await go(token);
  if (res.status === 401) {
    // Maybe revoked early or the clock is off: one forced refresh, then give up.
    token = await accessToken({ force: true }).catch(() => null);
    if (token) res = await go(token);
  }
  return res;
}

const notSignedIn = (res) => json(res, 401, { error: { code: 'bridge_not_signed_in', message: 'Not signed in to ChatGPT.' } });

async function handle(req, res) {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (url.pathname === '/auth/callback' && req.method === 'GET') {
    try {
      await finishSignIn(url.searchParams);
      console.log(`Signed in${store.email ? ` as ${store.email}` : ''}.`);
      return page(res, 200, 'Signed in to ChatGPT', 'You can close this tab and go back to Planeswalk.');
    } catch (e) {
      console.error('Sign-in failed:', e.message);
      return page(res, 400, 'Sign-in did not finish', e.message);
    }
  }

  if (!cors(req, res)) return json(res, 403, { error: { code: 'bridge_origin', message: 'This page may not use the ChatGPT helper.' } });
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  // Web pages must send this header, which forces a CORS check first: a plain form post from another site can't.
  if (req.headers.origin && req.headers['x-planeswalk'] !== '1') return json(res, 403, { error: { code: 'bridge_header', message: 'Missing header.' } });

  if (url.pathname === '/status' && req.method === 'GET') {
    return json(res, 200, { ok: true, version: 1, signedIn: signedIn(), email: store.email ?? null, planUsage: !!store.scopes?.includes(PLAN_SCOPE), signingIn: !!pending });
  }

  if (url.pathname === '/signin' && req.method === 'POST') {
    const link = authorizeUrl();
    openBrowser(link);
    return json(res, 200, { url: link });
  }

  if (url.pathname === '/signout' && req.method === 'POST') {
    await signOut();
    console.log('Signed out.');
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/models' && req.method === 'GET') {
    const r = await api('/models', { headers: { Accept: 'application/json' } });
    if (!r) return notSignedIn(res);
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, r.status, body);
    const models = (body.models ?? body.data ?? []).filter((m) => m.visibility === undefined || m.visibility === 'list').map((m) => ({ slug: m.slug ?? m.id, name: m.display_name ?? m.slug ?? m.id }));
    return json(res, 200, { models });
  }

  if (url.pathname === '/responses' && req.method === 'POST') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { error: { code: 'bridge_bad_json', message: 'Bad request body.' } });
    }
    // Required on this route.
    body.store = false;
    body.stream = true;
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    let r;
    try {
      r = await api('/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body) }, ctrl.signal);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      return json(res, 502, { error: { code: 'bridge_upstream', message: `Couldn't reach OpenAI: ${e.message}` } });
    }
    if (!r) return notSignedIn(res);
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'text/event-stream', 'Cache-Control': 'no-cache' });
    try {
      for await (const chunk of r.body) res.write(chunk);
    } catch {
      /* the page stopped the request, or the connection dropped */
    }
    return res.end();
  }

  json(res, 404, { error: { code: 'bridge_not_found', message: 'Not found.' } });
}

await load();
const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: { code: 'bridge_error', message: e.message } });
    else res.end();
  });
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Is the helper already running?` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`ChatGPT helper for Planeswalk on http://${HOST}:${PORT}`);
  console.log(signedIn() ? `Signed in${store.email ? ` as ${store.email}` : ''}. Leave this running while you chat.` : 'Not signed in yet: choose ChatGPT in the deck chat and press "Sign in".');
  console.log(`Tokens are kept in ${STORE}. Stop with Ctrl+C.`);
});
