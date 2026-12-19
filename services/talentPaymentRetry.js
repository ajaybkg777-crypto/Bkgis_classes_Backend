import jwt from 'jsonwebtoken';
import { registrationFee } from '../config/talentFee.js';

// Re-entered form details can authorize paying a saved application, never reading
// its profile, credentials, receipts or admit card. Full recovery still uses email.
export function issuePaymentRetry(reg,profile,config){
  if(!reg||!['PAYMENT_PENDING','PAYMENT_FAILED'].includes(reg.paymentStatus)||reg.registrationStatus!=='FORM_SUBMITTED'||reg.profile.email!==profile.email)return null;
  return {accessToken:jwt.sign({scope:'talent-payment-retry',version:reg.credentialVersion||1},config.jwtSecret,{algorithm:'HS256',expiresIn:'15m',issuer:'bkg-talent-checkout',audience:'bkg-talent-payment-retry',subject:String(reg._id)}),expiresIn:900};
}
export function readPaymentRetry(token,config){
  if(typeof token!=='string'||token.length>2000)return null;
  try{const claims=jwt.verify(token,config.jwtSecret,{algorithms:['HS256'],issuer:'bkg-talent-checkout',audience:'bkg-talent-payment-retry'});return claims.scope==='talent-payment-retry'&&/^[a-f0-9]{24}$/.test(claims.sub)&&Number.isSafeInteger(claims.version)&&claims.version>=1?claims:null;}catch{return null;}
}
export function paymentRetryRecord(reg){
  return {registrationStatus:reg.registrationStatus,paymentStatus:reg.paymentStatus,amountPaise:registrationFee(reg),currency:'INR'};
}
