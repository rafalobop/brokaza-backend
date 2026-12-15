import test from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { createMagicLinkRateLimit } from '../src/routes/authRoutes';
import { createRateLimiter, type DistributedRateLimiter } from '../src/utils/rateLimit';
import { startTestServer, TestServer } from './helpers/testServer';

// Limiter global falso (sin Postgres): cuenta en memoria y deja pasar hasta `max`.
function fakeGlobalLimiter(max: number): DistributedRateLimiter & { calls: number } {
  const limiter = {
    calls: 0,
    async check(): Promise<boolean> {
      limiter.calls += 1;
      return limiter.calls <= max;
    }
  };
  return limiter;
}

async function withServer(
  globalMax: number,
  fn: (post: (email: unknown, xff?: string) => Promise<Response>, global: { calls: number }) => Promise<void>
): Promise<void> {
  const global = fakeGlobalLimiter(globalMax);
  const router = express.Router();
  router.post(
    '/api/auth/request-magic-link',
    createMagicLinkRateLimit({ ip: createRateLimiter(10, 60_000), email: createRateLimiter(10, 60_000), global }),
    (_req, res) => res.json({ success: true })
  );
  const server: TestServer = await startTestServer(router);
  try {
    const post = (email: unknown, xff?: string) =>
      fetch(`${server.baseUrl}/api/auth/request-magic-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(xff ? { 'X-Forwarded-For': xff } : {}) },
        body: JSON.stringify({ email })
      });
    await fn(post, global);
  } finally {
    await server.close();
  }
}

test('magic link rate limit - el tope global corta aunque se roten IP (X-Forwarded-For) y email', async () => {
  await withServer(3, async (post) => {
    for (let i = 0; i < 3; i++) {
      const res = await post(`victima${i}@example.com`, `198.51.100.${i}`);
      assert.strictEqual(res.status, 200, `request ${i} debería pasar`);
    }
    const blocked = await post('victima99@example.com', '198.51.100.99');
    assert.strictEqual(blocked.status, 429);
    assert.match((await blocked.json()).error, /Demasiados intentos/);
  });
});

test('magic link rate limit - un body sin email válido no consume cupo global (el controller ya responde 400)', async () => {
  await withServer(1, async (post, global) => {
    await post(undefined);
    await post('no-es-un-email');
    assert.strictEqual(global.calls, 0);
    const res = await post('real@example.com');
    assert.strictEqual(res.status, 200);
  });
});

test('magic link rate limit - el límite por email sigue funcionando antes del global', async () => {
  await withServer(1000, async (post) => {
    for (let i = 0; i < 10; i++) {
      assert.strictEqual((await post('Juan@X.com', `203.0.113.${i}`)).status, 200);
    }
    assert.strictEqual((await post(' juan@x.com ', '203.0.113.200')).status, 429);
  });
});
