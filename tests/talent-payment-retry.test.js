import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../app.js';
import { TalentRegistration,TalentSettings } from '../models/TalentExam.js';
import { issuePaymentRetry,readPaymentRetry,paymentRetryRecord } from '../services/talentPaymentRetry.js';
import { createStudentSession,readStudentSession } from '../services/talentCredentials.js';

const origin='https://example.test',config={origins:[origin],nodeEnv:'test',databaseReady:()=>true,jwtSecret:'synthetic-only-'.repeat(6),talent:{keyId:'rzp_test_synthetic',keySecret:'synthetic-gateway-secret',fileKey:'a'.repeat(64)}};
const makeReg=()=>({_id:'a'.repeat(24),registrationId:'BKG-7M4K2P8R',credentialVersion:1,registrationStatus:'FORM_SUBMITTED',paymentStatus:'PAYMENT_FAILED',profile:{name:'Synthetic Student',email:'student@example.test',mobile:'9876543210'},amountPaise:10000,orderId:'order_Saved1234',orderState:'ready',passwordHash:'PRIVATE_PASSWORD',accessTokenHash:'PRIVATE_ACCESS',documents:[{diskName:'PRIVATE_FILE'}]});
test('retry tokens are short lived, payment-only and cannot authorize a private student session',()=>{
  const reg=makeReg(),issued=issuePaymentRetry(reg,reg.profile,config),claims=readPaymentRetry(issued.accessToken,config);
  assert.equal(claims.sub,reg._id);assert.equal(claims.exp-claims.iat,900);assert.equal(readStudentSession(issued.accessToken,config),null);assert.equal(readPaymentRetry(createStudentSession(reg,config),config),null);
  assert.equal(issuePaymentRetry({...reg,paymentStatus:'PAYMENT_SUCCESS'},reg.profile,config),null);assert.equal(issuePaymentRetry({...reg,paymentStatus:'PAYMENT_REFUNDED'},reg.profile,config),null);assert.equal(issuePaymentRetry(reg,{...reg.profile,email:'other@example.test'},config),null);
  assert.equal(readPaymentRetry(issued.accessToken+'tampered',config),null);
  const expired=jwt.sign({scope:'talent-payment-retry',version:1},config.jwtSecret,{subject:reg._id,expiresIn:-1,issuer:'bkg-talent-checkout',audience:'bkg-talent-payment-retry'});assert.equal(readPaymentRetry(expired,config),null);
  const safe=paymentRetryRecord(reg);assert.deepEqual(Object.keys(safe).sort(),['amountPaise','currency','paymentStatus','registrationStatus']);assert.ok(!JSON.stringify(safe).includes('PRIVATE'));
});
test('payment-only checkout reuses a saved order and blocks private data, modified fees, invalid signatures and double payment',async t=>{
  const reg=makeReg(),settings={paymentHold:false,schoolName:'BKG CLASSES'};let fetched=0;
  const gateway={fetchOrder:async id=>{fetched++;assert.equal(id,reg.orderId);return {id,amount:10000,currency:'INR',receipt:reg.registrationId,status:'attempted'};},createOrder:async()=>{throw Error('Must reuse saved order');},fetchPayment:async()=>{throw Error('Invalid signatures must not query payment');}};
  t.mock.method(TalentRegistration,'findById',async()=>reg);t.mock.method(TalentSettings,'findOne',()=>({lean:async()=>settings}));
  const client=request(createApp({...config,talentGateway:gateway})),token=issuePaymentRetry(reg,reg.profile,config).accessToken,path='/api/v1/public/talent/payment-retry';
  const call=(method,suffix='',body)=>client[method](path+suffix).set('Origin',origin).set('X-Registration-Token',token).send(body);
  const view=await call('get');assert.equal(view.status,200);assert.deepEqual(view.body.data.registration,paymentRetryRecord(reg));assert.ok(!JSON.stringify(view.body).includes(reg.profile.email));
  for(const suffix of ['/credentials','/change-password','/receipt','/admit-card'])assert.equal((await call('post',suffix,{})).status,404);
  assert.equal((await client.get('/api/v1/public/talent/registrations/'+reg.registrationId).set('Origin',origin).set('X-Registration-Token',token)).status,404);
  assert.equal((await call('post','/order',{amount:100})).status,400);assert.equal(fetched,0);
  for(let n=0;n<2;n++){const order=await call('post','/order',{});assert.equal(order.status,200);assert.equal(order.body.data.order.id,reg.orderId);assert.equal(order.body.data.order.amount,10000);}assert.equal(fetched,2);
  assert.equal((await call('post','/verify',{razorpay_order_id:reg.orderId,razorpay_payment_id:'pay_Fake1234',razorpay_signature:'f'.repeat(64)})).status,400);assert.equal(reg.paymentStatus,'PAYMENT_FAILED');
  reg.paymentStatus='PAYMENT_SUCCESS';reg.registrationStatus='REGISTRATION_CONFIRMED';assert.equal((await call('post','/order',{})).status,409);assert.equal(fetched,2);
  reg.credentialVersion++;assert.equal((await call('get')).status,401);
});
