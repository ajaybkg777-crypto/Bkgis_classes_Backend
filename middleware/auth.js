import jwt from 'jsonwebtoken';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AdminUser } from '../models/AdminUser.js';
import { AdminSession } from '../models/AdminSession.js';

export function fail(status, code, message) { return Object.assign(new Error(message), { status, code, safeMessage: true }); }
export function cookieName(config) { return config.nodeEnv === 'production' ? '__Host-bkg_admin' : 'bkg_admin'; }
export function cookieOptions(config) { return { httpOnly: true, secure: config.nodeEnv === 'production', sameSite: 'strict', path: '/' }; }
export function readCookie(req, name) {
  const matches = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(name + '='));
  if (matches.length !== 1) return null;
  try { return decodeURIComponent(matches[0].slice(name.length + 1)); } catch { return null; }
}
export function csrfFor(sessionId, secret) { return createHmac('sha256', secret).update('csrf:' + sessionId).digest('hex'); }
export function requireOrigin(origins) {
  return (req, _res, next) => origins.includes(req.get('Origin')) ? next() : next(fail(403, 'ORIGIN_DENIED', 'A trusted request origin is required'));
}
export function requireCsrf(req, _res, next) {
  const supplied = req.get('X-CSRF-Token'); const expected = req.auth.csrfToken;
  if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return next(fail(403, 'CSRF_INVALID', 'Invalid CSRF token'));
  next();
}
export function requireAuth(config) {
  return async (req, _res, next) => {
    const token = readCookie(req, cookieName(config));
    if (!token) throw fail(401, 'UNAUTHENTICATED', 'Sign in to continue');
    if (!config.jwtSecret) throw fail(503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');
    let claims;
    try { claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: 'bkg-api', audience: 'bkg-admin' }); }
    catch { throw fail(401, 'SESSION_EXPIRED', 'Session is invalid or expired'); }
    if (typeof claims.sub !== 'string' || !/^[a-f0-9]{24}$/.test(claims.sub) || typeof claims.sid !== 'string' || !/^[a-f0-9]{24}$/.test(claims.sid)) throw fail(401, 'SESSION_INVALID', 'Invalid session');
    if(config.databaseReady&&!config.databaseReady())throw fail(503,'DATABASE_UNAVAILABLE','Database is temporarily unavailable');
    const session = await AdminSession.findOne({ _id: claims.sid, userId: claims.sub, revokedAt: null }).lean();
    if (!session || session.expiresAt <= new Date()) throw fail(401, 'SESSION_EXPIRED', 'Session is invalid or expired');
    const user = await AdminUser.findById(claims.sub).lean();
    if (!user?.active || session.tokenVersion !== user.tokenVersion) throw fail(401, 'SESSION_EXPIRED', 'Session is invalid or expired');
    req.auth = { user, session, csrfToken: csrfFor(String(session._id), config.jwtSecret) };
    next();
  };
}
// Managers cannot read the all-institute financial dashboard. New module routes
// must opt into a permission; never accept a role supplied in a request body.
export const permissions = Object.freeze({
  super_admin: ['dashboard:read', 'staff:read', 'staff:write', 'courses:write', 'website:write'],
  admin: ['dashboard:read', 'courses:write', 'website:write'], examination_manager: [], admission_manager: [],
});
export function requirePermission(permission) {
  return (req, _res, next) => permissions[req.auth?.user.role]?.includes(permission) ? next() : next(fail(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
}
