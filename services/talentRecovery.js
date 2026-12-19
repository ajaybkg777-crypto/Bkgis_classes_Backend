import mongoose from 'mongoose';
import { randomBytes,randomUUID } from 'node:crypto';
import { TalentRegistration,TalentDelivery } from '../models/TalentExam.js';
import { fail } from '../middleware/auth.js';
import { fingerprint,tokenHash,validToken } from './talentValidation.js';
import { serverFilter } from '../utils/serverFilter.js';
import { createPasswordSetup } from './talentCredentials.js';
import { emailReady } from './talentEmail.js';

export const recoveryNotice='If these details match a saved application, a private recovery link will be emailed to its registered address. Check your inbox and spam folder. You do not need to fill the form again.';
export function recoveryIdentity(body){
  const fields=['name','dateOfBirth','fatherMobile','email'];
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!fields.includes(key))||fields.some(key=>typeof body[key]!=='string'))throw fail(400,'INVALID_RECOVERY_DETAILS','Enter the student name, date of birth, father contact number and registered email.');
  const profile=Object.fromEntries(fields.map(key=>[key,body[key].trim().normalize('NFKC')]));
  profile.email=profile.email.toLowerCase();
  const birth=new Date(profile.dateOfBirth+'T00:00:00Z');
  if(!profile.name||profile.name.length>180||/[\x00-\x1f\x7f]/.test(profile.name)||!/^\d{4}-\d{2}-\d{2}$/.test(profile.dateOfBirth)||!Number.isFinite(birth.getTime())||birth.toISOString().slice(0,10)!==profile.dateOfBirth||profile.dateOfBirth<'1900-01-01'||profile.dateOfBirth>=new Date().toISOString().slice(0,10)||! /^[6-9]\d{9}$/.test(profile.fatherMobile)||profile.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))throw fail(400,'INVALID_RECOVERY_DETAILS','Enter valid student details and the email used in the original form.');
  return {fingerprint:fingerprint({...profile,parentMobile:profile.fatherMobile}),email:profile.email};
}
export async function queuePaymentRecovery(body,config){
  const identity=recoveryIdentity(body);
  if(!emailReady(config))throw fail(503,'RECOVERY_UNAVAILABLE','Email recovery is temporarily unavailable. Use your saved payment link or contact BKG CLASSES on 9203171375.');
  const now=new Date(),expiresAt=new Date(now.getTime()+15*60*1000),issued=createPasswordSetup(config),session=await mongoose.startSession();
  try{await session.withTransaction(async()=>{
    const reg=await TalentRegistration.findOneAndUpdate(serverFilter({examKey:'talent-search',fingerprint:identity.fingerprint,'profile.email':identity.email,$or:[{paymentRecoveryRequestedAt:{$exists:false}},{paymentRecoveryRequestedAt:{$lte:new Date(now.getTime()-60000)}}]}),{$set:{paymentRecoveryHash:issued.passwordSetupHash,paymentRecoveryExpiresAt:expiresAt,paymentRecoveryRequestedAt:now}},{session,returnDocument:'after'});
    if(!reg)return;
    await TalentDelivery.create([{key:reg.id+':payment-resume:'+randomUUID(),registrationId:reg._id,channel:'email',purpose:'payment_resume',recoveryTokenCiphertext:issued.passwordSetupCiphertext,recoveryExpiresAt:expiresAt}],{session});
  });}finally{await session.endSession();}
}
export async function consumePaymentRecovery(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='token')||!validToken(body.token))throw fail(400,'INVALID_RECOVERY_LINK','This recovery link is invalid, expired or already used. Request a new link.');
  const accessToken=randomBytes(32).toString('base64url');
  const reg=await TalentRegistration.findOneAndUpdate(serverFilter({paymentRecoveryHash:tokenHash(body.token),paymentRecoveryExpiresAt:{$gt:new Date()}}),{$set:{accessTokenHash:tokenHash(accessToken)},$unset:{paymentRecoveryHash:1,paymentRecoveryExpiresAt:1}},{returnDocument:'after'});
  if(!reg)throw fail(400,'INVALID_RECOVERY_LINK','This recovery link is invalid, expired or already used. Request a new link.');
  return {registrationId:reg.registrationId,accessToken};
}
