import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { settingsInput } from '../services/talentValidation.js';
import { settingsFee,registrationFee } from '../config/talentFee.js';
import { checkOrder,validatePaymentAmount } from '../services/talentPayments.js';
import { TalentPayment,TalentRegistration } from '../models/TalentExam.js';
import { createApp } from '../app.js';
test('admin fee is integer paise, at least INR 1; legacy records retain INR 100',()=>{
 for(const feePaise of [100,150,10000,10000000])assert.equal(settingsInput({feePaise}).feePaise,feePaise);
 for(const feePaise of [0,1,99,-100,100.5,NaN,Infinity,'100',null,{},10000001])assert.throws(()=>settingsInput({feePaise}),{status:400});
 assert.equal(settingsFee({}),100);assert.equal(registrationFee({}),10000);
 assert.equal(registrationFee({amountPaise:100}),100);
 for(const Model of [TalentRegistration,TalentPayment]){
  assert.equal(new Model({amountPaise:100}).validateSync()?.errors.amountPaise,undefined);
  assert.ok(new Model({amountPaise:99}).validateSync()?.errors.amountPaise);
 }
});
test('orders, captured amounts and refunds match the saved registration rather than current settings',()=>{
 const reg={registrationId:'BKG-TSE-11111111111111',amountPaise:100};
 const order={id:'order_12345',amount:100,currency:'INR',receipt:reg.registrationId};
 checkOrder(order,reg);validatePaymentAmount({amount:100,amount_refunded:0},reg);
 validatePaymentAmount({amount:100,amount_refunded:100},reg);
 assert.throws(()=>checkOrder({...order,amount:10000},reg),{status:502});
 assert.throws(()=>validatePaymentAmount({amount:10000},reg),{status:400});
 assert.throws(()=>validatePaymentAmount({amount:100,amount_refunded:101},reg),{status:400});
 checkOrder({...order,amount:10000},{...reg,amountPaise:10000});
});
test('fee update endpoint requires a staff session',async()=>{
 assert.equal((await request(createApp({origins:[]})).patch('/api/v1/admin/talent/settings/fee').send({feePaise:100,version:1})).status,401);
});
