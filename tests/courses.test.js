import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { courseInput } from '../routes/courseRoutes.js';
import { createApp } from '../app.js';

test('course input rejects query operators, unknown fields and invalid values', () => {
  for (const body of [null, [], {}, { name: { $ne: null } }, { name: ' ' }, { fees: -1 }, { fees: Infinity }, { fees: '100' }, { active: 'true' }, { $set: { name: 'Forged' } }, { description: 'x'.repeat(5001) }]) {
    assert.throws(() => courseInput(body), { status: 400 });
  }
  assert.deepEqual(courseInput({ name: ' JEE ', fees: 0, active: false }), { name: 'JEE', fees: 0, active: false });
});
test('anonymous users cannot manage courses and unavailable catalogs fail promptly', async () => {
  const app = createApp({ origins: ['http://127.0.0.1:5174'], databaseReady: () => false });
  for (const method of ['get', 'post', 'patch']) {
    const path = '/api/v1/admin/courses' + (method === 'patch' ? '/bad' : '');
    assert.equal((await request(app)[method](path).send({ name: 'Forbidden' })).status, 401);
  }
  assert.equal((await request(app).get('/api/v1/public/courses')).status, 503);
});
