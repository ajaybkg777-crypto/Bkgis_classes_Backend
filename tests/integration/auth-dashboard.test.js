import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../app.js';
import { AdminUser } from '../../models/AdminUser.js';
import { AdminSession } from '../../models/AdminSession.js';
import { Student, Course, Teacher, Batch, Admission, Exam, ExamRegistration, ExamAttempt, Payment, Notification } from '../../models/Institute.js';
import { validateDashboard, validateSession } from '../helpers/adminContracts.js';

test('real MongoDB authentication, permissions, financial aggregates and session lifecycle', { timeout: 60_000 }, async t => {
  // This suite never uses the application DB name. Only its own random test DB
  // is removed on completion, including when an assertion fails.
  const dbName = 'bkg_admin_test_' + randomUUID().replaceAll('-', '').slice(0, 20);
  mongoose.set('strictQuery', true); mongoose.set('sanitizeFilter', true);
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    assert.equal(mongoose.connection.name, dbName);
    assert.match(dbName, /^bkg_admin_test_[a-f0-9]{20}$/);
    await mongoose.connection.dropDatabase(); await mongoose.disconnect();
  });
  await Promise.all([AdminUser.init(), AdminSession.init()]);
  const origin = 'http://127.0.0.1:5174';
  const config = { origins: [origin], nodeEnv: 'test', jwtSecret: randomBytes(48).toString('hex') };
  const app = createApp(config);
  const password = 'integration-only-password';
  const passwordHash = await bcrypt.hash(password, 12);
  const superUser = await AdminUser.create({ name: 'Test Super Admin', email: 'super@example.test', role: 'super_admin', passwordHash });
  await AdminUser.create({ name: 'Exam Manager', email: 'exam@example.test', role: 'examination_manager', passwordHash });
  await AdminUser.create({ name: 'Admission Manager', email: 'admission@example.test', role: 'admission_manager', passwordHash });
  await AdminUser.create({ name: 'Admin', email: 'admin@example.test', role: 'admin', passwordHash });
  await AdminUser.create({ name: 'Inactive', email: 'inactive@example.test', role: 'admin', passwordHash, active: false });
  const agent = request.agent(app);
  const login = (client, email = 'super@example.test', extra = {}) => client.post('/api/v1/auth/login').set('Origin', origin).send({ email, password, ...extra });
  let csrf, sessionCookie;

  await t.test('rejects anonymous access, malicious origins and malformed credentials', async () => {
    assert.equal((await request(app).get('/api/v1/auth/me')).status, 401);
    assert.equal((await request(app).get('/api/v1/admin/dashboard')).status, 401);
    assert.equal((await request(app).post('/api/v1/auth/login').send({ email: 'super@example.test', password })).status, 403);
    assert.equal((await login(agent, 'super@example.test', { password: 'wrong' })).status, 401);
    assert.equal((await login(agent, 'missing@example.test')).status, 401);
    assert.equal((await login(agent, { $ne: null })).status, 400);
    assert.equal((await login(agent, 'inactive@example.test')).status, 401);
  });
  await t.test('issues HttpOnly session and restores the exact admin frontend session contract', async () => {
    const response = await login(agent, 'super@example.test', { remember: true });
    assert.equal(response.status, 200); validateSession(response.body.data);
    assert.match(response.headers['set-cookie'][0], /HttpOnly/);
    assert.match(response.headers['set-cookie'][0], /SameSite=Strict/);
    assert.match(response.headers['set-cookie'][0], /Max-Age=604800/);
    sessionCookie = response.headers['set-cookie'][0].split(';')[0];
    assert.doesNotMatch(JSON.stringify(response.body), /passwordHash|integration-only-password/);
    const me = await agent.get('/api/v1/auth/me'); assert.equal(me.status, 200);
    csrf = me.body.data.csrfToken; assert.equal(csrf, response.body.data.csrfToken);
    const dashboard = await agent.get('/api/v1/admin/dashboard'); assert.equal(dashboard.status, 200);
    validateDashboard(dashboard.body.data); assert.equal(dashboard.body.data.totals.students, 0);
  });
  await t.test('aggregates real records and excludes unverified money, drafts and student-only notices', async () => {
    const past = new Date(Date.now() - 24 * 60 * 60_000);
    const course = await Course.create({ name: 'Test course', fees: 1500 });
    const student = await Student.create({ name: 'Test student', courseId: course._id });
    await Student.create({ name: 'Inactive student', status: 'inactive' });
    await Teacher.create({ name: 'Test teacher' });
    await Batch.create({ name: 'Test batch', courseId: course._id, capacity: 20 });
    await Admission.create({ studentId: student._id, courseId: course._id, status: 'approved' });
    const exam = await Exam.create({ name: 'Test exam', date: new Date(Date.now() + 86400_000), status: 'upcoming' });
    await Exam.create({ name: 'Draft exam', date: new Date(Date.now() + 86400_000) });
    await Exam.create({ name: 'Completed exam', date: past, status: 'completed' });
    await ExamRegistration.create({ studentId: student._id, examId: exam._id });
    await ExamAttempt.create({ studentId: student._id, examId: exam._id, status: 'evaluated', percentage: 85 });
    await Payment.create({ studentId: student._id, amountPaise: 12345, method: 'upi', status: 'approved', verifiedAt: new Date(Date.now() - 1000), verifiedBy: superUser._id });
    await Payment.create({ studentId: student._id, amountPaise: 99900, method: 'cash' });
    // Legacy inconsistent approved record must never count as verified revenue.
    await Payment.collection.insertOne({ studentId: student._id, amountPaise: 88800, method: 'bank', status: 'approved', createdAt: new Date(), updatedAt: new Date() });
    await Notification.create({ title: 'Staff notice', message: 'For staff', audience: 'staff', published: true });
    await Notification.create({ title: 'Private student notice', message: 'For students', audience: 'students', published: true });
    await Notification.create({ title: 'Draft notice', message: 'Unpublished', audience: 'all' });
    const response = await agent.get('/api/v1/admin/dashboard?period=6m');
    assert.equal(response.status, 200); const data = validateDashboard(response.body.data);
    assert.deepEqual(data.totals, { students: 1, admissions: 1, courses: 1, teachers: 1, batches: 1, examRegistrations: 1, upcomingExams: 1, completedExams: 1, feesCollected: 123.45, pendingPayments: 1 });
    assert.equal(data.charts.feeCollection.reduce((sum, row) => sum + row.amount, 0), 123.45);
    assert.equal(data.charts.performance[0].percentage, 85);
    assert.equal(data.charts.courseDistribution.reduce((sum, row) => sum + row.students, 0), 1);
    assert.equal(data.recent.exams.length, 1); assert.equal(data.recent.notifications.length, 1);
    assert.ok(data.recent.payments.some(row => row.detail.includes('awaiting verification')));
    assert.equal((await agent.get('/api/v1/admin/dashboard?period=bad')).status, 400);
    assert.equal((await agent.get('/api/v1/admin/dashboard?period=12m')).body.data.charts.registrations.length, 12);
  });
  await t.test('connects admin course publishing to the public catalog with CSRF and role enforcement', async () => {
    const endpoint = '/api/v1/admin/courses';
    const body = { name: 'Published integration course', description: 'Website content', duration: '12 months', eligibility: 'Class 12', fees: 1200.50, active: false };
    assert.equal((await agent.post(endpoint).set('Origin', origin).send(body)).status, 403);
    assert.equal((await agent.post(endpoint).set('X-CSRF-Token', csrf).send(body)).status, 403);
    assert.equal((await agent.post(endpoint).set('Origin', origin).set('X-CSRF-Token', csrf).send({ ...body, name: { $ne: null } })).status, 400);
    const created = await agent.post(endpoint).set('Origin', origin).set('X-CSRF-Token', csrf).send(body);
    assert.equal(created.status, 201);
    const id = created.body.data.course._id;
    const catalog = () => request(app).get('/api/v1/public/courses');
    assert.ok(!(await catalog()).body.data.items.some(row => row._id === id));
    const update = data => agent.patch(endpoint + '/' + id).set('Origin', origin).set('X-CSRF-Token', csrf).send(data);
    assert.equal((await update({ active: true, name: 'Updated course' })).status, 200);
    let published = (await catalog()).body.data.items.find(row => row._id === id);
    assert.equal(published.name, 'Updated course'); assert.equal(published.fees, 1200.50);
    assert.equal(published.createdAt, undefined);
    assert.equal((await update({ active: false })).status, 200);
    assert.ok(!(await catalog()).body.data.items.some(row => row._id === id));
    assert.ok((await agent.get(endpoint)).body.data.items.some(row => row._id === id));
    assert.equal((await agent.patch(endpoint + '/invalid').set('Origin', origin).set('X-CSRF-Token', csrf).send({ active: true })).status, 400);
    for (const [email, expected] of [['admin@example.test', 200], ['exam@example.test', 403], ['admission@example.test', 403]]) {
      const client = request.agent(createApp(config));
      const session = await login(client, email);
      assert.equal(session.status, 200);
      assert.equal((await client.get(endpoint)).status, expected);
      const write = await client.post(endpoint).set('Origin', origin).set('X-CSRF-Token', session.body.data.csrfToken).send({ name: 'Role test', active: false });
      assert.equal(write.status, expected === 200 ? 201 : 403);
    }
  });
  await t.test('enforces all four roles on the server and rejects forged tokens', async () => {
    // Independent apps keep deliberate login-throttling coverage separate.
    for (const [email, dashboardStatus] of [['exam@example.test', 403], ['admission@example.test', 403], ['admin@example.test', 200]]) {
      const client = request.agent(createApp(config)); assert.equal((await login(client, email)).status, 200);
      assert.equal((await client.get('/api/v1/admin/dashboard')).status, dashboardStatus);
      assert.equal((await client.get('/api/v1/admin/users')).status, 403);
      assert.equal((await client.get('/api/v1/admin/manage/options/payments')).status,email==='admin@example.test'?200:403);
      assert.equal((await client.get('/api/v1/admin/manage/options/students')).status,200);
    }
    const token = jwt.sign({ sid: new mongoose.Types.ObjectId().toString() }, 'wrong-secret', { subject: String(superUser._id), issuer: 'bkg-api', audience: 'bkg-admin' });
    assert.equal((await request(app).get('/api/v1/auth/me').set('Cookie', 'bkg_admin=' + token)).status, 401);
  });
  await t.test('requires trusted Origin and CSRF for every staff mutation and logout', async () => {
    const body = { name: 'New staff', email: 'new@example.test', role: 'admission_manager', password };
    assert.equal((await agent.post('/api/v1/admin/users').set('Origin', origin).send(body)).status, 403);
    assert.equal((await agent.post('/api/v1/admin/users').set('Origin', origin).set('X-CSRF-Token', 'é'.repeat(64)).send(body)).status, 403);
    const created = await agent.post('/api/v1/admin/users').set('Origin', origin).set('X-CSRF-Token', csrf).send(body);
    assert.equal(created.status, 201); assert.equal(created.body.data.user.role, 'admission_manager');
    assert.equal((await agent.post('/api/v1/admin/users').set('Origin', origin).set('X-CSRF-Token', csrf).send(body)).status, 409);
    const staffClient = request.agent(createApp(config)); await login(staffClient, 'new@example.test');
    const changed = await agent.patch('/api/v1/admin/users/' + created.body.data.user.id).set('Origin', origin).set('X-CSRF-Token', csrf).send({ active: false });
    assert.equal(changed.status, 200); assert.equal((await staffClient.get('/api/v1/auth/me')).status, 401);
    assert.equal((await agent.get('/api/v1/admin/users?pageSize=1000')).status, 400);
    const users = await agent.get('/api/v1/admin/users'); assert.equal(users.status, 200);
    assert.doesNotMatch(JSON.stringify(users.body), /passwordHash|csrfToken/);
    assert.equal((await agent.post('/api/v1/auth/logout').set('Origin', origin)).status, 403);
    assert.equal((await agent.post('/api/v1/auth/logout').set('Origin', 'https://evil.example').set('X-CSRF-Token', csrf)).status, 403);
    assert.equal((await agent.post('/api/v1/auth/logout').set('Origin', origin).set('X-CSRF-Token', csrf)).status, 204);
    assert.equal((await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie)).status, 401);
  });
  await t.test('rejects revoked, expired and deactivated sessions and throttles repeated logins', async () => {
    const client = request.agent(createApp(config)); const response = await login(client, 'admin@example.test');
    assert.doesNotMatch(response.headers['set-cookie'][0], /Max-Age=/);
    await AdminSession.updateMany({ userId: (await AdminUser.findOne({ email: 'admin@example.test' }))._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await client.get('/api/v1/auth/me')).status, 401);
    const limited = request.agent(createApp(config));
    for (let i = 0; i < 10; i++) assert.equal((await login(limited, 'x@example.test', { password: 'wrong' })).status, 401);
    assert.equal((await login(limited, 'x@example.test')).status, 429);
  });
});
