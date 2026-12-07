import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../app.js';
import { readConfig } from '../config/env.js';

const origin = 'http://localhost:5173';
const app = createApp({ origins: [origin], databaseReady: () => true });

test('liveness does not disclose database configuration and sets security headers', async () => {
  const response = await request(app).get('/api/v1/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.status, 'ok');
  assert.equal(response.headers['x-powered-by'], undefined);
  assert.ok(response.headers['content-security-policy']);
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.ok(response.headers['x-request-id']);
  assert.doesNotMatch(JSON.stringify(response.body), /mongodb|secret/i);
});
test('readiness returns 503 when database is unavailable', async () => {
  const offline = createApp({ origins: [origin], databaseReady: () => false });
  assert.equal((await request(offline).get('/api/v1/ready')).status, 503);
  assert.equal((await request(app).get('/api/v1/ready')).status, 200);
});
test('allows configured browser origin and rejects unknown origins', async () => {
  const allowed = await request(app).get('/api/v1/health').set('Origin', origin);
  assert.equal(allowed.headers['access-control-allow-origin'], origin);
  const denied = await request(app).get('/api/v1/health').set('Origin', 'https://unknown.example');
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'ORIGIN_DENIED');
});
test('unknown routes return structured 404 without exposing private files', async () => {
  for (const path of ['/api/v1/student/results', '/uploads/receipt.pdf']) {
    const result = await request(app).get(path);
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, 'NOT_FOUND');
  }
});

test('admin routes reject unauthenticated requests before querying private data', async () => {
  for (const path of ['/api/v1/admin/dashboard', '/api/v1/admin/users', '/api/v1/admin/students']) assert.equal((await request(app).get(path)).status, 401);
});
test('malformed JSON returns safe error', async () => {
  const result = await request(app).post('/api/v1/unknown').set('Content-Type', 'application/json').send('{"password":');
  assert.equal(result.status, 400);
  assert.equal(result.body.error.message, 'Invalid request');
  assert.doesNotMatch(JSON.stringify(result.body), /password/);
});
test('configuration rejects missing URI, invalid port and origin paths', () => {
  const config = { MONGODB_URI: 'mongodb://127.0.0.1:27017/test', CLIENT_ORIGINS: origin, JWT_SECRET: 'test-only-secret-with-at-least-32-bytes' };
  assert.throws(() => readConfig({ CLIENT_ORIGINS: origin }), /MONGODB_URI/);
  assert.throws(() => readConfig({ ...config, PORT: 'bad' }), /PORT/);
  assert.throws(() => readConfig({ ...config, CLIENT_ORIGINS: origin + '/path' }), /origins/);
  assert.equal(readConfig(config).port, 5000);
  assert.throws(() => readConfig({ ...config, JWT_SECRET: '' }), /JWT_SECRET/);
  assert.throws(() => readConfig({ ...config, NODE_ENV: 'production' }), /HTTPS/);
});


test('rejected origins and malformed API bodies are never cacheable',async()=>{
 for(const response of [await request(app).get('/api/v1/health').set('Origin','https://evil.example'),await request(app).post('/api/v1/unknown').set('Content-Type','application/json').send('{bad')])assert.equal(response.headers['cache-control'],'private, no-store');
});

test('temporary service errors are useful but disclose no infrastructure details',async()=>{const offline=createApp({origins:[origin],databaseReady:()=>false});const response=await request(offline).get('/api/v1/public/site');assert.equal(response.status,503);assert.equal(response.body.error.code,'SERVICE_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(response.body),/mongodb|mongodb.net|password|stack/i);});
