import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentActivationRequired,verifyPaymentConnection } from '../services/talentActivation.js';
const live={keyId:'rzp_live_synthetic',keySecret:'synthetic',fileKey:'a'.repeat(64),webhookSecret:'synthetic-webhook'};
test('live payments can activate with an unpublished examination schedule',()=>{
  assert.equal(paymentActivationRequired({paymentHold:true,examDate:null,registrationClosesAt:null,syllabus:[],pattern:''},{paymentHold:false},live),true);
});
test('activation requires gateway credentials, private storage and a live webhook secret',()=>{
  for(const field of ['keyId','keySecret','fileKey','webhookSecret'])assert.throws(()=>paymentActivationRequired({paymentHold:true},{paymentHold:false},{...live,[field]:''}),e=>e.status===400);
  assert.equal(paymentActivationRequired({paymentHold:true},{paymentHold:false},{...live,keyId:'rzp_test_synthetic',webhookSecret:''}),true);
});
test('ordinary content edits and pausing payments remain possible during a provider configuration outage',()=>{
  assert.equal(paymentActivationRequired({paymentHold:false},{title:'Updated examination',paymentHold:false},{}),false);
  assert.equal(paymentActivationRequired({paymentHold:false},{paymentHold:true},{}),false);
  assert.equal(paymentActivationRequired({paymentHold:true},{instructions:'Updated instructions'},{}),false);
});
test('payment connection check is read-only and does not confuse provider authentication with an admin login failure',async()=>{
  let calls=0;await verifyPaymentConnection({findOrder:async receipt=>{assert.equal(receipt,'bkg-configuration-check');calls++;return [];}});assert.equal(calls,1);
  await assert.rejects(verifyPaymentConnection({findOrder:async()=>{throw Object.assign(new Error('Provider rejected credentials'),{status:401,code:'GATEWAY_AUTH_FAILED'});}}),e=>e.status===502&&e.code==='GATEWAY_AUTH_FAILED');
});
