import { Router } from 'express';
import { health, readiness } from '../controllers/healthController.js';

export function healthRoutes(databaseReady) {
  const router = Router();
  router.get('/health', health);
  router.get('/ready', readiness(databaseReady));
  return router;
}
