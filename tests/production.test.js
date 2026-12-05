import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../config/env.js';
import { productionIssues } from '../utils/checkProduction.js';
import { cookieName,cookieOptions } from '../middleware/auth.js';
const env={NODE_ENV:'production',MONGODB_URI:'mongodb+srv://synthetic.example.test/database',CLIENT_ORIGINS:'https://bkgclasses.in,https://admin.bkgclasses.in',PUBLIC_SITE_URL:'https://bkgclasses.in',JWT_SECRET:'synthetic-production-only-secret-with-more-than-32-bytes',FILE_ENCRYPTION_KEY:'a'.repeat(64),UPLOADS_DIR:'/var/data/uploads',TRUST_PROXY_HOPS:'1'};
test('production preflight blocks test payments, incomplete live keys and ephemeral uploads',()=>{
  const clean=readConfig(env);assert.deepEqual(productionIssues(clean,env).errors,[]);assert.ok(productionIssues(clean,env).warnings.length);
  assert.ok(productionIssues(readConfig({...env,RAZORPAY_KEY_ID:'rzp_test_fixture',RAZORPAY_KEY_SECRET:'fixture'}),env).errors.some(v=>v.includes('test keys')));
  assert.ok(productionIssues(readConfig({...env,RAZORPAY_KEY_ID:'rzp_live_fixture',RAZORPAY_KEY_SECRET:'fixture'}),env).errors.some(v=>v.includes('WEBHOOK')));
  assert.ok(productionIssues(clean,{...env,UPLOADS_DIR:''}).errors.some(v=>v.includes('UPLOADS_DIR')));
  assert.ok(productionIssues(readConfig({...env,FILE_ENCRYPTION_KEY:''}),env).errors.some(v=>v.includes('64 hex')));
  assert.equal(cookieName(clean),'__Host-bkg_admin');assert.equal(cookieOptions(clean).secure,true);assert.equal(cookieOptions(clean).httpOnly,true);assert.equal(cookieOptions(clean).sameSite,'strict');
});
