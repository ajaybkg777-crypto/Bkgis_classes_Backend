import { readConfig } from '../config/env.js';
import { emailReady } from '../services/talentEmail.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
export function productionIssues(config,env=process.env){
  const errors=[],warnings=[];
  if(config.nodeEnv!=='production')errors.push('NODE_ENV must be production');
  if(!config.talent.publicSiteUrl?.startsWith('https://'))errors.push('PUBLIC_SITE_URL requires HTTPS');
  if(!/^[a-f0-9]{64}$/i.test(config.talent.fileKey||''))errors.push('FILE_ENCRYPTION_KEY must be 64 hex characters; preserve the existing key for migrated documents/credentials');
  if(!env.UPLOADS_DIR)errors.push('UPLOADS_DIR must point to persistent storage');
  if(config.talent.keyId?.startsWith('rzp_test_'))errors.push('Remove Razorpay test keys before production deployment');
  if(!!config.talent.keyId!==!!config.talent.keySecret)errors.push('Configure both Razorpay key ID and secret, or leave both empty');
  if(config.talent.keyId&&!config.talent.webhookSecret)errors.push('Live Razorpay keys require RAZORPAY_WEBHOOK_SECRET');
  if(!config.talent.keyId)warnings.push('Payments are unavailable until live Razorpay keys and webhooks are configured');
  if(!emailReady(config.talent))warnings.push('Automatic email is unavailable until the selected provider and verified sender are configured');
  if(!config.trustProxyHops)warnings.push('Set TRUST_PROXY_HOPS for the known hosting proxy before relying on client-IP rate limits');
  return {errors,warnings};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  try{const result=productionIssues(readConfig());for(const value of result.warnings)console.log('NOTICE: '+value);for(const value of result.errors)console.error('ERROR: '+value);if(result.errors.length)process.exitCode=1;else console.log('PASS production environment checks; service authentication, DNS and live payments still need end-to-end verification.');}
  catch{console.error('ERROR: Invalid production environment. Verify MongoDB URI, HTTPS origins, JWT secret and provider settings; secrets were not logged.');process.exitCode=1;}
}
