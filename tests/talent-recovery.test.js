import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../app.js';
import { TalentRegistration,TalentDelivery } from '../models/TalentExam.js';
import { recoveryIdentity,queuePaymentRecovery,consumePaymentRecovery,recoveryNotice } from '../services/talentRecovery.js';
import { readStudentPassword } from '../services/talentCredentials.js';
import { tokenHash,fingerprint } from '../services/talentValidation.js';
import { deliverTalentNotifications } from '../services/talentNotifications.js';

const profile={name:'Test Student',dateOfBirth:'2014-01-02',fatherMobile:'9876543210',email:'student@example.test'};
const config={fileKey:'a'.repeat(64),emailProvider:'brevo',emailFrom:'noreply@example.test',brevoUser:'synthetic',brevoKey:'synthetic',publicSiteUrl:'https://example.test'};
test('recovery validates four identity fields and rejects query operators, malformed dates and alternate recipients',()=>{
  assert.deepEqual(recoveryIdentity({...profile,name:' TEST  STUDENT ',email:'STUDENT@example.test'}),{fingerprint:fingerprint({...profile,parentMobile:profile.fatherMobile}),email:profile.email});
  for(const body of [null,[],{...profile,to:'attacker@example.test'},{...profile,name:{$ne:''}},{...profile,dateOfBirth:'2014-02-30'},{...profile,email:'student@example.test\r\nBcc:attacker@example.test'},{...profile,fatherMobile:'123'},{...profile,dateOfBirth:'2999-01-01'}])assert.throws(()=>recoveryIdentity(body),error=>error.status===400);
  for(const name of ['paymentRecoveryHash','paymentRecoveryExpiresAt','paymentRecoveryRequestedAt'])assert.equal(TalentRegistration.schema.path(name).options.select,false);
  assert.equal(TalentDelivery.schema.path('recoveryTokenCiphertext').options.select,false);
});
test('recovery queues only an encrypted private link for the original email, atomically and with a cooldown',async t=>{
  let lookup,update,queued,transactions=0,ended=0,found=true;
  const session={withTransaction:async fn=>{transactions++;await fn();},endSession:async()=>{ended++;}};
  t.mock.method(mongoose,'startSession',async()=>session);
  t.mock.method(TalentRegistration,'findOneAndUpdate',async(filter,changes,options)=>{lookup=filter;update=changes;assert.equal(options.session,session);return found?{_id:'a'.repeat(24),id:'a'.repeat(24)}:null;});
  t.mock.method(TalentDelivery,'create',async(rows,options)=>{queued=rows[0];assert.equal(options.session,session);});
  await queuePaymentRecovery(profile,config);
  assert.equal(lookup['profile.email'],profile.email);assert.equal(lookup.fingerprint,fingerprint({...profile,parentMobile:profile.fatherMobile}));assert.equal(lookup.$or.length,2);
  assert.equal(Object.keys(update.$set).sort().join(','),'paymentRecoveryExpiresAt,paymentRecoveryHash,paymentRecoveryRequestedAt');
  assert.ok(update.$set.paymentRecoveryExpiresAt-Date.now()<=900000);assert.ok(update.$set.paymentRecoveryExpiresAt-Date.now()>890000);
  const token=readStudentPassword(queued.recoveryTokenCiphertext,config);assert.match(token,/^[A-Za-z0-9_-]{43}$/);assert.equal(tokenHash(token),update.$set.paymentRecoveryHash);assert.ok(!JSON.stringify(queued).includes(token));
  assert.equal(queued.channel,'email');assert.equal(queued.purpose,'payment_resume');assert.equal(transactions,1);assert.equal(ended,1);
  found=false;queued=null;await queuePaymentRecovery(profile,config);assert.equal(queued,null);assert.equal(ended,2);
  await assert.rejects(queuePaymentRecovery(profile,{...config,brevoKey:''}),error=>error.status===503);assert.equal(transactions,2);
});
test('recovery token exchange is single-use, time bounded and rotates the private checkout token without changing payment or serial number',async t=>{
  const token='T'.repeat(43);let stored=tokenHash(token),expiry=new Date(Date.now()+60000),accessHash='old';
  t.mock.method(TalentRegistration,'findOneAndUpdate',async(filter,update)=>{
    assert.ok(filter.paymentRecoveryExpiresAt.$gt instanceof Date);
    if(filter.paymentRecoveryHash!==stored||expiry<=filter.paymentRecoveryExpiresAt.$gt)return null;
    assert.deepEqual(Object.keys(update.$set),['accessTokenHash']);assert.deepEqual(Object.keys(update.$unset).sort(),['paymentRecoveryExpiresAt','paymentRecoveryHash']);
    stored=null;accessHash=update.$set.accessTokenHash;return {registrationId:'BKG-7M4K2P8R'};
  });
  const results=await Promise.allSettled([consumePaymentRecovery({token}),consumePaymentRecovery({token})]);assert.equal(results.filter(row=>row.status==='fulfilled').length,1);
  const result=results.find(row=>row.status==='fulfilled').value;assert.equal(result.registrationId,'BKG-7M4K2P8R');assert.match(result.accessToken,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(result.accessToken,token);assert.equal(tokenHash(result.accessToken),accessHash);
  stored=tokenHash(token);expiry=new Date(Date.now()-1);await assert.rejects(consumePaymentRecovery({token}),error=>error.code==='INVALID_RECOVERY_LINK');
  for(const body of [{token:'invalid'},{token,registrationId:'BKG-000001'},{token:{$ne:null}}])await assert.rejects(consumePaymentRecovery(body),error=>error.status===400);
});
test('email worker sends a pending application recovery link without credentials or false payment confirmation',async t=>{
  let queued,reg,delivered=[],updates=[];
  t.mock.method(mongoose,'startSession',async()=>({withTransaction:async fn=>fn(),endSession:async()=>{}}));
  t.mock.method(TalentRegistration,'findOneAndUpdate',async(_filter,update)=>{reg={_id:'a'.repeat(24),id:'a'.repeat(24),registrationId:'BKG-7M4K2P8R',profile,paymentStatus:'PAYMENT_FAILED',registrationStatus:'FORM_SUBMITTED',...update.$set};return reg;});
  t.mock.method(TalentDelivery,'create',async rows=>{queued={...rows[0],_id:'b'.repeat(24),id:'b'.repeat(24)};});
  await queuePaymentRecovery(profile,config);
  const token=readStudentPassword(queued.recoveryTokenCiphertext,config),original={...queued};
  t.mock.method(TalentRegistration,'updateMany',async()=>({}));t.mock.method(TalentDelivery,'updateMany',async()=>({}));
  t.mock.method(TalentDelivery,'findOneAndUpdate',()=>({select:async()=>{const row=queued;queued=null;return row;}}));
  t.mock.method(TalentRegistration,'findById',()=>({select:()=>({populate:async()=>reg})}));
  t.mock.method(TalentDelivery,'updateOne',async(_filter,update)=>{updates.push(update);});
  await deliverTalentNotifications(config,()=>{throw Error('Unexpected provider request');},async(_config,message)=>{delivered.push(message);return {providerId:'synthetic-id'};});
  assert.equal(delivered.length,1);assert.equal(delivered[0].to,profile.email);assert.equal(delivered[0].actionUrl,'https://example.test/talent-search/recover#token='+token);assert.equal(delivered[0].credentials,undefined);assert.ok(!delivered[0].subject.includes('confirmed'));assert.ok(delivered[0].text.includes('15 minutes'));assert.equal(updates.at(-1).$set.status,'provider_accepted');assert.equal(updates.at(-1).$unset.recoveryTokenCiphertext,1);
  for(const change of [{paymentRecoveryHash:'changed'},{paymentRecoveryExpiresAt:new Date(Date.now()-1)}]){queued={...original};Object.assign(reg,change);await deliverTalentNotifications(config,fetch,async()=>{throw Error('Must not send stale link');});assert.equal(updates.at(-1).$set.lastErrorCode,'RECOVERY_LINK_EXPIRED');}
});
test('recovery HTTP requests hide matching status and reject untrusted origins and repeated abuse',async t=>{
  const origin='https://example.test';let match=false;
  t.mock.method(mongoose,'startSession',async()=>({withTransaction:async fn=>fn(),endSession:async()=>{}}));
  t.mock.method(TalentRegistration,'findOneAndUpdate',async()=>match?{_id:'a'.repeat(24),id:'a'.repeat(24)}:null);
  t.mock.method(TalentDelivery,'create',async()=>{});
  const app=createApp({origins:[origin],databaseReady:()=>true,talent:config,nodeEnv:'test',jwtSecret:'synthetic'.repeat(8)}),client=request(app),path='/api/v1/public/talent/registration-recovery';
  const unknown=await client.post(path).set('Origin',origin).send(profile);assert.equal(unknown.status,202);assert.equal(unknown.body.data.message,recoveryNotice);
  match=true;const known=await client.post(path).set('Origin',origin).send(profile);assert.equal(known.status,202);assert.deepEqual(known.body,unknown.body);
  assert.equal((await client.post(path).set('Origin','https://untrusted.example').send(profile)).status,403);
  for(let n=0;n<3;n++)assert.equal((await client.post(path).set('Origin',origin).send(profile)).status,202);
  assert.equal((await client.post(path).set('Origin',origin).send(profile)).status,429);
});
