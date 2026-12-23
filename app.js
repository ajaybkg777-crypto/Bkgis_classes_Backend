import {schoolAdminRoutes,schoolPublicRoutes} from './routes/schoolRoutes.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { isDatabaseReady } from './config/database.js';
import { requestContext, notFound, errorHandler } from './middleware/errors.js';
import { fail } from './middleware/auth.js';
import { healthRoutes } from './routes/healthRoutes.js';
import { authRoutes } from './routes/authRoutes.js';
import { adminRoutes } from './routes/adminRoutes.js';
import { publicCourseRoutes, adminCourseRoutes } from './routes/courseRoutes.js';
import { cmsPublicRoutes, cmsAdminRoutes } from './routes/cmsRoutes.js';
import { managementRoutes } from './routes/managementRoutes.js';
import { publicUploadsDir } from './config/storage.js';
import { talentPublicRoutes,talentAdminRoutes,talentWebhookRoute } from './routes/talentRoutes.js';
export function createApp(config = {}) {
  const app = express();
  const ready = config.databaseReady || isDatabaseReady;
  app.disable('x-powered-by');
  if(config.trustProxyHops)app.set('trust proxy',config.trustProxyHops);
  app.use('/api', (_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  app.use(requestContext, helmet(), cors({ credentials: true, origin(origin, done) { done(origin && !config.origins?.includes(origin) ? fail(403, 'ORIGIN_DENIED', 'Origin not allowed') : null, true); } }));
  app.use('/api/v1',async(req,res,next)=>{
    if(!config.waitForInitialization||['/health','/ready'].includes(req.path))return next();
    const controller=new AbortController(),closed=()=>controller.abort();res.once('close',closed);
    try{
      const initialized=await config.waitForInitialization(controller.signal);
      if(controller.signal.aborted)return;
      if(!initialized){res.set('Retry-After','5');throw fail(503,'SERVICE_STARTING','Online services are starting. Please try again shortly');}
      next();
    }finally{res.removeListener('close',closed);}
  });
  app.post('/api/v1/talent/webhook',...talentWebhookRoute(config));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/v1', healthRoutes(ready));
  app.use('/api/v1/auth', authRoutes(config));
  app.use('/api/v1/public', publicCourseRoutes(ready), cmsPublicRoutes(ready));
  app.use('/api/v1/public/talent',talentPublicRoutes(config,ready));
  app.use('/api/v1/public/schools',schoolPublicRoutes(ready));
  app.use('/api/v1/admin/schools',schoolAdminRoutes(config));
  app.use('/api/v1/admin/talent',talentAdminRoutes(config));
  app.use('/api/v1/admin/courses', adminCourseRoutes(config));
  app.use('/api/v1/admin/cms', cmsAdminRoutes(config));
  app.use('/api/v1/admin/manage', managementRoutes(config));
  app.use('/api/v1/admin', adminRoutes(config));
  app.use('/media', express.static(publicUploadsDir, { dotfiles: 'deny', index: false, setHeaders(res) { res.set('X-Content-Type-Options', 'nosniff'); } }));
  app.use(notFound, errorHandler);
  return app;
}
