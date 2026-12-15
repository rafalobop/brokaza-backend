import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { startTestServer, TestServer } from './helpers/testServer';
import { getSession } from '../src/controllers/authController';
import {
  refreshTenantSession,
  setSessionCookies,
  __setGetUserFnForTests,
  __setRefreshSessionFnForTests,
  RefreshedSession,
  SessionServiceUnavailableError
} from '../src/services/tenantSession';

// Sesión de tenant con refresh_token: el access_token (JWT, 8 h) vence y la sesión se renueva sola
// con el refresh_token, sin pedir un magic link nuevo. Supabase Auth se stubbea en el límite
// (getUser / refreshSession) — el resto (controller, cookies, single-flight) corre real.

let server: TestServer;

const validUser = (id: string) => async () => ({ data: { user: { id, email: `${id}@test.com` } }, error: null });
const expired = async () => ({ data: { user: null }, error: { name: 'AuthApiError', message: 'JWT expired' } });

function setCookies(res: Response): string[] {
  return res.headers.getSetCookie();
}

test('tenantSession - setup', async () => {
  const router = express.Router();
  router.get('/api/auth/session', getSession);
  router.get('/set', (_req, res) => {
    setSessionCookies(res, 'access-nuevo', null);
    res.end();
  });
  server = await startTestServer(router);
});

test('access_token vigente: autentica sin renovar ni reescribir cookies', async () => {
  __setGetUserFnForTests(validUser('agente-1'));
  __setRefreshSessionFnForTests(async () => { throw new Error('no debería renovar'); });

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_session=a1; brokaza_refresh=r1' } });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { authenticated: true, tenant: { id: 'agente-1', email: 'agente-1@test.com' } });
  assert.strictEqual(setCookies(res).length, 0);
});

test('access_token vencido + refresh_token válido: renueva la sesión y reescribe las dos cookies', async () => {
  __setGetUserFnForTests(expired);
  __setRefreshSessionFnForTests(async (rt) => {
    assert.strictEqual(rt, 'r1');
    return { accessToken: 'a2', refreshToken: 'r2', userId: 'agente-1', email: 'agente-1@test.com' };
  });

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_session=a1; brokaza_refresh=r1' } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).authenticated, true);
  const cookies = setCookies(res);
  assert.ok(cookies.some(c => c.startsWith('brokaza_session=a2;') && /HttpOnly/i.test(c)), cookies.join(' | '));
  assert.ok(cookies.some(c => c.startsWith('brokaza_refresh=r2;') && /HttpOnly/i.test(c)), cookies.join(' | '));
});

test('sin access_token (cookie borrada por el navegador) pero con refresh_token: renueva igual', async () => {
  __setGetUserFnForTests(async () => { throw new Error('no debería validar un access_token inexistente'); });
  __setRefreshSessionFnForTests(async () => ({ accessToken: 'a3', refreshToken: 'r3', userId: 'agente-1', email: null }));

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_refresh=r2' } });
  assert.strictEqual((await res.json()).authenticated, true);
  assert.ok(setCookies(res).some(c => c.startsWith('brokaza_session=a3;')));
});

test('refresh_token revocado (logout en otro lado): no autenticado y borra las dos cookies', async () => {
  __setGetUserFnForTests(expired);
  __setRefreshSessionFnForTests(async () => null);

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_session=a1; brokaza_refresh=revocado' } });
  assert.deepStrictEqual(await res.json(), { authenticated: false });
  const cookies = setCookies(res);
  assert.ok(cookies.some(c => c.startsWith('brokaza_session=;')), cookies.join(' | '));
  assert.ok(cookies.some(c => c.startsWith('brokaza_refresh=;')), cookies.join(' | '));
});

test('Supabase caído al renovar: 503 y NO borra las cookies (no desloguea por un fallo de red)', async () => {
  __setGetUserFnForTests(expired);
  __setRefreshSessionFnForTests(async () => { throw new SessionServiceUnavailableError('fetch failed'); });

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_session=a1; brokaza_refresh=r1' } });
  assert.strictEqual(res.status, 503);
  assert.strictEqual(setCookies(res).length, 0);
});

test('sesión vieja sin refresh_token (login anterior al deploy) y vencida: no autenticado', async () => {
  __setGetUserFnForTests(expired);
  __setRefreshSessionFnForTests(async () => { throw new Error('no hay refresh_token para usar'); });

  const res = await fetch(`${server.baseUrl}/api/auth/session`, { headers: { Cookie: 'brokaza_session=a1' } });
  assert.deepStrictEqual(await res.json(), { authenticated: false });
});

test('single-flight: polls paralelos con el mismo refresh_token comparten UNA renovación', async () => {
  let calls = 0;
  let release!: (v: RefreshedSession) => void;
  __setRefreshSessionFnForTests(() => {
    calls++;
    return new Promise<RefreshedSession>((resolve) => { release = resolve; });
  });

  const pending = [refreshTenantSession('rt-compartido'), refreshTenantSession('rt-compartido'), refreshTenantSession('rt-compartido')];
  release({ accessToken: 'a', refreshToken: 'r-rotado', userId: 'u', email: null });
  const results = await Promise.all(pending);

  assert.strictEqual(calls, 1);
  assert.ok(results.every(r => r?.refreshToken === 'r-rotado'));
  // Una request que llega apenas después con la cookie vieja (ya en vuelo) recibe el mismo resultado.
  assert.strictEqual((await refreshTenantSession('rt-compartido'))?.refreshToken, 'r-rotado');
  assert.strictEqual(calls, 1);
});

test('single-flight: un error transitorio no se memoriza (el próximo intento vuelve a llamar)', async () => {
  let calls = 0;
  __setRefreshSessionFnForTests(async () => {
    calls++;
    if (calls === 1) throw new SessionServiceUnavailableError('timeout');
    return { accessToken: 'a', refreshToken: 'r', userId: 'u', email: null };
  });

  await assert.rejects(refreshTenantSession('rt-x'), SessionServiceUnavailableError);
  assert.strictEqual((await refreshTenantSession('rt-x'))?.accessToken, 'a');
  assert.strictEqual(calls, 2);
});

test('login sin refresh_token (frontend viejo): borra un refresh previo para no renovar como otro usuario', async () => {
  const res = await fetch(`${server.baseUrl}/set`, { headers: { Cookie: 'brokaza_refresh=de-otro-usuario' } });
  const cookies = setCookies(res);
  assert.ok(cookies.some(c => c.startsWith('brokaza_session=access-nuevo;')));
  assert.ok(cookies.some(c => c.startsWith('brokaza_refresh=;')), cookies.join(' | '));
});

test('tenantSession - teardown', async () => {
  __setGetUserFnForTests(null);
  __setRefreshSessionFnForTests(null);
  await server.close();
});
