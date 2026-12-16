import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { AdminUser, publicUser } from '../models/AdminUser.js';
import { AdminSession } from '../models/AdminSession.js';
import { requireAuth, requireOrigin, requireCsrf, cookieName, cookieOptions, csrfFor, readCookie, fail } from '../middleware/auth.js';
import { randomBytes } from 'node:crypto';
import {LoginRateStore} from '../services/loginRateStore.js';

const dummyHash = bcrypt.hash(randomBytes(32).toString('hex'), 12);
export function authRoutes(config) {
  const router = Router(); const authenticated = requireAuth(config);
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, ...(config.nodeEnv==='production'?{store:new LoginRateStore()}:{}), skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: { code: 'LOGIN_RATE_LIMITED', message: 'Too many login attempts; try again later', requestId: req.requestId } }) });
  router.get('/me', authenticated, (req, res) => res.json({ data: { user: publicUser(req.auth.user), csrfToken: req.auth.csrfToken } }));
  router.post('/login', requireOrigin(config.origins), loginLimit, async (req, res) => {
    if(config.databaseReady&&!config.databaseReady())throw fail(503,'DATABASE_UNAVAILABLE','Database is temporarily unavailable');
    if (!config.jwtSecret) throw fail(503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');
    const { email, password, remember = false } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72 || typeof remember !== 'boolean') throw fail(400, 'INVALID_CREDENTIALS', 'Invalid login request');
    const user = await AdminUser.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash');
    const matches = await bcrypt.compare(password, user?.passwordHash || await dummyHash);
    if (!matches || !user?.active) throw fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    const lifetime = remember ? 7 * 24 * 60 * 60 : 8 * 60 * 60;
    const session = await AdminSession.create({ userId: user._id, tokenVersion: user.tokenVersion, expiresAt: new Date(Date.now() + lifetime * 1000) });
    const token = jwt.sign({ sid: String(session._id) }, config.jwtSecret, { algorithm: 'HS256', subject: String(user._id), issuer: 'bkg-api', audience: 'bkg-admin', expiresIn: lifetime });
    // Rotate any prior signed session on this browser after credentials succeed.
    const oldToken = readCookie(req, cookieName(config));
    if (oldToken) {
      let oldClaims;
      try { oldClaims = jwt.verify(oldToken, config.jwtSecret, { algorithms: ['HS256'], issuer: 'bkg-api', audience: 'bkg-admin' }); } catch { /* expired or invalid cookie */ }
      if (/^[a-f0-9]{24}$/.test(oldClaims?.sid || '') && oldClaims.sub === String(user._id)) await AdminSession.updateOne({ _id: oldClaims.sid, userId: user._id }, { $set: { revokedAt: new Date() } });
    }
    res.cookie(cookieName(config), token, { ...cookieOptions(config), ...(remember ? { maxAge: lifetime * 1000 } : {}) });
    res.json({ data: { user: publicUser(user), csrfToken: csrfFor(String(session._id), config.jwtSecret) } });
  });
  router.post('/logout', requireOrigin(config.origins), authenticated, requireCsrf, async (req, res) => {
    await AdminSession.updateOne({ _id: req.auth.session._id }, { $set: { revokedAt: new Date() } });
    res.clearCookie(cookieName(config), cookieOptions(config)); res.status(204).end();
  });
  return router;
}
