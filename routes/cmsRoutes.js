import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { publicUploadsUrl } from '../config/storage.js';
import defaults from '../config/siteDefaults.json' with { type: 'json' };
import { SiteContent, AuditLog, Enquiry } from '../models/Content.js';
import { fail, requireAuth, requirePermission, requireOrigin, requireCsrf } from '../middleware/auth.js';
export { defaults };
export function validateContent(value, template, key = '') {
  if (typeof template === 'string') {
    if (typeof value !== 'string' || value.length > 10000) throw fail(400, 'INVALID_CONTENT', 'Invalid text');
    if (/href|src|image|url|link/i.test(key) && value && !/^(https?:\/\/[^\s]+|\/(?!\/)[^\s]*|tel:\+?[\d ()-]+|mailto:[^\s@]+@[^\s@]+\.[^\s@]+|#[\w-]*)$/i.test(value)) throw fail(400, 'INVALID_URL', 'Use a valid website, phone, email or local media URL');
    return value;
  }
  if (typeof template === 'number') { if (typeof value !== 'number' || !Number.isFinite(value)) throw fail(400, 'INVALID_CONTENT', 'Invalid number'); return value; }
  if (typeof template === 'boolean') { if (typeof value !== 'boolean') throw fail(400, 'INVALID_CONTENT', 'Invalid option'); return value; }
  if (Array.isArray(template)) {
    if (!Array.isArray(value) || value.length > 100) throw fail(400, 'INVALID_CONTENT', 'Use at most 100 items');
    return value.map(item => validateContent(item, template[0], key));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !Object.hasOwn(template, k))) throw fail(400, 'INVALID_CONTENT', 'Unexpected content field');
  const output = {};
  for (const [k, sample] of Object.entries(template)) {
    // Optional fields in heterogeneous cards are permitted but still validated when present.
    if (value[k] !== undefined) output[k] = validateContent(value[k], sample, k);
  }
  return output;
}
function fullTemplate(section) {
  const out = structuredClone(section.defaults);
  for (const value of Object.values(out)) if (Array.isArray(value) && value[0] && typeof value[0] === 'object') value[0] = Object.assign({}, ...value);
  return out;
}
export async function initializeContent() {
  await SiteContent.init();
  for (const [section, definition] of Object.entries(defaults)) await SiteContent.updateOne({ section }, { $setOnInsert: { values: definition.defaults, version: 1 } }, { upsert: true });
}
export function cmsPublicRoutes(ready) {
  const router = Router();
  router.use((_req, _res, next) => ready() ? next() : next(fail(503, 'DATABASE_UNAVAILABLE', 'Website unavailable')));
  router.get('/site', async (_req, res) => {
    const rows = await SiteContent.find().lean();
    res.json({ data: { sections: Object.fromEntries(Object.entries(defaults).map(([section, definition]) => [section, rows.find(row => row.section === section)?.values || definition.defaults])) } });
  });
  const enquiryLimit = rateLimit({ windowMs: 3600000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
  router.post('/enquiries', enquiryLimit, async (req, res) => {
    const { name, mobile, email = '', message } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length > 180 || typeof mobile !== 'string' || !/^\+?[\d ()-]{7,20}$/.test(mobile) || typeof email !== 'string' || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || typeof message !== 'string' || !message.trim() || message.length > 2000) throw fail(400, 'INVALID_ENQUIRY', 'Check your enquiry details');
    const item = await Enquiry.create({ name: name.trim(), mobile: mobile.trim(), email: email.trim(), message: message.trim() });
    res.status(201).json({ data: { id: item.id } });
  });
  router.get('/announcements', async (_req, res) => {
    const { Notification } = await import('../models/Institute.js');
    res.json({ data: { items: await Notification.find({ published: true, audience: 'all' }).select('title message createdAt').sort({ createdAt: -1 }).limit(20).lean() } });
  });
  return router;
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
export function cmsAdminRoutes(config) {
  const router = Router();
  router.use(requireAuth(config), requirePermission('website:write'));
  router.get('/', async (_req, res) => {
    const rows = await SiteContent.find().lean();
    res.json({ data: { sections: Object.entries(defaults).map(([key, def]) => {
      const row = rows.find(r => r.section === key);
      return { key, title: def.title, fields: def.fields, defaults: def.defaults, values: row?.values || def.defaults, version: row?.version || 0 };
    }) } });
  });
  router.use(requireOrigin(config.origins), requireCsrf);
  router.put('/:section', async (req, res) => {
    const definition = defaults[req.params.section];
    if (!definition || !Object.hasOwn(defaults, req.params.section)) throw fail(404, 'NOT_FOUND', 'Section not found');
    const { values, version } = req.body || {};
    if (!Number.isSafeInteger(version) || version < 0) throw fail(400, 'INVALID_VERSION', 'Reload the editor');
    const template = fullTemplate(definition);
    const normalized = {};
    if (!values || Object.keys(values).length !== Object.keys(template).length) throw fail(400, 'INVALID_CONTENT', 'Missing content fields');
    for (const [key, sample] of Object.entries(template)) normalized[key] = validateContent(values[key], sample, definition.fields[key].kind === 'url' ? 'url' : definition.fields[key].kind === 'image' ? 'image' : key);
    const item = await SiteContent.findOneAndUpdate({ section: req.params.section, version }, { $set: { values: normalized, updatedBy: req.auth.user._id }, $inc: { version: 1 } }, { returnDocument: 'after' });
    if (!item) throw fail(409, 'CONTENT_CONFLICT', 'This page changed in another editor. Reload before saving');
    await AuditLog.create({ actor: req.auth.user._id, action: 'publish', resource: 'website', recordId: item.section });
    res.json({ data: { version: item.version, values: item.values } });
  });
  router.post('/media/upload', upload.single('image'), async (req, res) => {
    const buffer = req.file?.buffer;
    const png = buffer?.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpg = buffer?.[0] === 255 && buffer?.[1] === 216 && buffer?.[2] === 255;
    const webp = buffer?.toString('ascii',0,4) === 'RIFF' && buffer?.toString('ascii',8,12) === 'WEBP';
    if (!png && !jpg && !webp) throw fail(400, 'INVALID_IMAGE', 'Upload a PNG, JPEG or WebP image');
    const filename = randomUUID() + (png ? '.png' : jpg ? '.jpg' : '.webp');
    const dir = publicUploadsUrl;
    await mkdir(dir, { recursive: true }); await writeFile(new URL(filename, dir), buffer, { flag: 'wx' });
    await AuditLog.create({ actor: req.auth.user._id, action: 'upload', resource: 'media', recordId: filename });
    res.status(201).json({ data: { url: '/media/' + filename } });
  });
  return router;
}
