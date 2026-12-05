import { Router } from 'express';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { AdminUser, publicUser } from '../models/AdminUser.js';
import { AdminSession } from '../models/AdminSession.js';
import { requireAuth, requirePermission, requireOrigin, requireCsrf, fail } from '../middleware/auth.js';
import { dashboardData } from '../services/dashboard.js';

const assignableRoles = ['admin', 'examination_manager', 'admission_manager'];
export function adminRoutes(config) {
  const router = Router(); router.use(requireAuth(config));
  router.get('/dashboard', requirePermission('dashboard:read'), async (req, res) => {
    const period = req.query.period || '6m';
    if (!['6m', '12m', 'year'].includes(period)) throw fail(400, 'INVALID_PERIOD', 'Invalid dashboard period');
    res.json({ data: await dashboardData(period) });
  });
  router.get('/users', requirePermission('staff:read'), async (req, res) => {
    const page = Number(req.query.page || 1); const pageSize = Number(req.query.pageSize || 20);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100_000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw fail(400, 'INVALID_PAGINATION', 'Invalid pagination');
    const [users, total] = await Promise.all([AdminUser.find().select('name email role active').sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(), AdminUser.countDocuments()]);
    res.json({ data: { items: users.map(user => ({ ...publicUser(user), active: user.active })), page, pageSize, total } });
  });
  router.post('/users', requirePermission('staff:write'), requireOrigin(config.origins), requireCsrf, async (req, res) => {
    const { name, email, password, role } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length > 120 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 72 || !assignableRoles.includes(role)) throw fail(400, 'INVALID_STAFF', 'Invalid staff details; use a password of at least 12 characters');
    const user = await AdminUser.create({ name: name.trim(), email: email.trim().toLowerCase(), passwordHash: await bcrypt.hash(password, 12), role });
    res.status(201).json({ data: { user: publicUser(user) } });
  });
  router.patch('/users/:id', requirePermission('staff:write'), requireOrigin(config.origins), requireCsrf, async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) throw fail(400, 'INVALID_ID', 'Invalid user identifier');
    if (req.params.id === String(req.auth.user._id)) throw fail(403, 'SELF_CHANGE_DENIED', 'Use a separate Super Admin to change this account');
    const body = req.body || {}; const keys = Object.keys(body);
    if (!keys.length || keys.some(key => !['active', 'role'].includes(key)) || ('active' in body && typeof body.active !== 'boolean') || ('role' in body && !assignableRoles.includes(body.role))) throw fail(400, 'INVALID_STAFF', 'Only a valid role or active status can be changed');
    // Super Admin accounts can only be provisioned/changed by the local operator.
    const user = await AdminUser.findOneAndUpdate({ _id: req.params.id, role: mongoose.trusted({ $in: assignableRoles }) }, { $set: body, $inc: { tokenVersion: 1 } }, { returnDocument: 'after', runValidators: true });
    if (!user) throw fail(404, 'USER_NOT_FOUND', 'Editable staff account not found');
    await AdminSession.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    res.json({ data: { user: { ...publicUser(user), active: user.active } } });
  });
  return router;
}
