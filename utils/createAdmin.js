import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import bcrypt from 'bcrypt';
import { readConfig } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { AdminUser, staffRoles } from '../models/AdminUser.js';

let rl;
try {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this command in an interactive local terminal');
  let hidden = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!hidden) process.stdout.write(chunk); done(); } });
  rl = createInterface({ input: process.stdin, output, terminal: true });
  const config = readConfig();
  const name = (await rl.question('Staff full name: ')).trim();
  const email = (await rl.question('Email address: ')).trim().toLowerCase();
  const role = (await rl.question('Role [super_admin/admin/examination_manager/admission_manager] (super_admin): ')).trim() || 'super_admin';
  async function passwordQuestion(label) {
    process.stdout.write(label); hidden = true;
    try { return await rl.question(''); } finally { hidden = false; process.stdout.write('\n'); }
  }
  const password = await passwordQuestion('Password (12+ characters, input hidden): ');
  const confirm = await passwordQuestion('Confirm password (input hidden): ');
  if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !staffRoles.includes(role) || password.length < 12 || Buffer.byteLength(password) > 72 || password !== confirm) throw new Error('Invalid account details or passwords do not match');
  await connectDatabase(config.mongoUri);
  await AdminUser.init();
  if (await AdminUser.exists({ email })) throw new Error('Account already exists; this command never overwrites an existing password');
  await AdminUser.create({ name, email, role, passwordHash: await bcrypt.hash(password, 12) });
  console.log('Staff account created. Sign in at http://127.0.0.1:5174/login');
} catch (error) {
  const allowed = ['Run this command in an interactive local terminal', 'Invalid account details or passwords do not match', 'Account already exists; this command never overwrites an existing password'];
  console.error(allowed.includes(error.message) ? error.message : 'Account creation failed. Check backend configuration and MongoDB; no credentials were logged.');
  process.exitCode = 1;
} finally { rl?.close(); await disconnectDatabase(); }
