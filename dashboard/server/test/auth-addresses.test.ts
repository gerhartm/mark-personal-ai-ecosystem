import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * No API answers without a sign-in, however its address is spelled. The router
 * decodes an address before matching it, so /%61pi/brief is /api/brief; until
 * 22 December 2026 the sign-in check looked at the raw address and let it by.
 */
const folder = mkdtempSync(join(tmpdir(), 'auth-addresses-'));
let app: import('fastify').FastifyInstance;
let database: typeof import('../src/db.js');

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  Object.assign(process.env, {
    CRYPTO_DB: join(folder, 'test.db'), NODE_ENV: 'test', AUTH_MODE: 'shared-password', AUTH_SESSION_SECRET: 's'.repeat(48), SOURCE_PROCESSING_ENABLED: 'false',
  });
  database = await import('../src/db.js');
  app = (await import('../src/index.js')).app;
  await app.ready();
});
afterAll(async () => {
  await app?.close();
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

const routes = [...readFileSync(resolve('src/index.ts'), 'utf8').matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`]+)['`]/g)]
  .map((match) => ({ method: match[1].toUpperCase(), path: match[2].replace(/:[a-zA-Z]+/g, 'x') }));
const open = (path: string) => path === '/api/health' || path.startsWith('/api/auth/') || path.startsWith('/api/internal/telegram-sync');

describe('the sign-in check', () => {
  it('refuses every API to a request without a session, in every spelling', async () => {
    const guarded = routes.filter((route) => route.path.startsWith('/api/') && !open(route.path));
    expect(guarded.length).toBeGreaterThan(90);
    for (const { method, path } of guarded) {
      for (const url of [path, path.replace('/api', '/%61pi'), path.replace('/api', '/ap%69'), path.replace('/api', '/%61%70%69')]) {
        const response = await app.inject({ method: method as any, url, ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }) });
        expect([method, url, response.statusCode]).toEqual([method, url, 401]);
        expect(response.headers['cache-control']).toBe('private, no-store');
      }
    }
    expect((await app.inject({ method: 'HEAD', url: '/%61pi/brief' })).statusCode).toBe(401);
  });

  it('is not fooled by an address that starts like an open one', async () => {
    for (const url of ['/api/healthx', '/api/health/../brief', '/api/auth/../brief', '/api/auth/%2e%2e/brief', '/api/auth/made-up']) {
      expect([url, (await app.inject({ url })).statusCode]).toEqual([url, 401]);
    }
  });

  it('leaves the health check, the sign-in and the website open', async () => {
    expect((await app.inject({ url: '/api/health' })).json().ok).toBe(true);
    expect((await app.inject({ url: '/api/auth/session' })).json()).toMatchObject({ authenticated: false });
    expect((await app.inject({ url: '/' })).statusCode).not.toBe(401);
    // Satoshi's own route answers for itself, with its own secret.
    expect([401, 503]).toContain((await app.inject({ method: 'POST', url: '/api/internal/telegram-sync', payload: {} })).statusCode);
  });
});
