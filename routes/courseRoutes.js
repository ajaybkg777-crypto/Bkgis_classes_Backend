import { Router } from 'express';
import mongoose from 'mongoose';
import { Course } from '../models/Institute.js';
import { fail, requireAuth, requirePermission, requireOrigin, requireCsrf } from '../middleware/auth.js';

export function courseInput(body) {
  const limits = { name: 180, description: 5000, duration: 120, eligibility: 2000 };
  if (!body || Array.isArray(body) || typeof body !== 'object' || !Object.keys(body).length || Object.keys(body).some(key => ![...Object.keys(limits), 'fees', 'active'].includes(key))) throw fail(400, 'INVALID_COURSE', 'Invalid course details');
  const result = {};
  for (const [key, value] of Object.entries(body)) {
    if (key in limits) {
      if (typeof value !== 'string' || value.length > limits[key] || (key === 'name' && !value.trim())) throw fail(400, 'INVALID_COURSE', 'Invalid course details');
      result[key] = value.trim();
    } else if (key === 'fees') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000_000) throw fail(400, 'INVALID_COURSE', 'Invalid course fees');
      result.fees = value;
    } else {
      if (typeof value !== 'boolean') throw fail(400, 'INVALID_COURSE', 'Invalid visibility');
      result.active = value;
    }
  }
  return result;
}
const fields = 'name description duration eligibility fees active';
export function publicCourseRoutes(databaseReady) {
  const router = Router();
  router.get('/courses', async (_req, res) => {
    if (!databaseReady()) throw fail(503, 'DATABASE_UNAVAILABLE', 'Course service unavailable');
    const items = await Course.find({ active: true }).select(fields).sort({ createdAt: 1, _id: 1 }).lean();
    res.json({ data: { items } });
  });
  return router;
}
export function adminCourseRoutes(config) {
  const router = Router();
  router.use(requireAuth(config), requirePermission('courses:write'));
  router.get('/', async (_req, res) => {
    res.json({ data: { items: await Course.find().select(fields).sort({ createdAt: -1, _id: -1 }).lean() } });
  });
  router.use(requireOrigin(config.origins), requireCsrf);
  router.post('/', async (req, res) => {
    const input = courseInput(req.body);
    if (!input.name) throw fail(400, 'INVALID_COURSE', 'Course name is required');
    const course = await Course.create(input);
    res.status(201).json({ data: { course } });
  });
  router.patch('/:id', async (req, res) => {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) throw fail(400, 'INVALID_ID', 'Invalid course identifier');
    const course = await Course.findByIdAndUpdate(req.params.id, { $set: courseInput(req.body) }, { returnDocument: 'after', runValidators: true });
    if (!course) throw fail(404, 'COURSE_NOT_FOUND', 'Course not found');
    res.json({ data: { course } });
  });
  return router;
}
