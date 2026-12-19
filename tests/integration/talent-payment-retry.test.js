import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { randomBytes,randomUUID,createHmac } from 'node:crypto';
import { createApp } from '../../app.js';
import { TalentRegistration,TalentPayment,TalentDelivery,TalentRegistrationCounter,TalentSettings } from '../../models/TalentExam.js';
import { Student } from '../../models/Institute.js';
import { AuditLog } from '../../models/Content.js';
import { fingerprint,tokenHash,normalizeName } from '../../services/talentValidation.js';

test('refilling a failed application opens its existing order, preserves private access and allocates one serial only after capture',{skip:!process.env.TEST_MONGODB_URI,timeout:60000},async t=>{
  const suffix=randomBytes(16).toString('hex'),models=[TalentRegistration,TalentPayment,TalentDelivery,TalentRegistrationCounter,TalentSettings],kinds=['registrations','payments','deliveries','counter','settings'],names=kinds.map(kind=>'security_retry_test_'+suffix+'_'+kind),created=[];
  try{
    mongoose.set('sanitizeFilter',true);mongoose.set('strictQuery',true);
    await mongoose.connect(process.env.TEST_MONGODB_URI,{serverSelectionTimeoutMS:10000,autoIndex:false,autoCreate:false});
    for(const name of names){assert.match(name,/^security_retry_test_[a-f0-9]{32}_(registrations|payments|deliveries|counter|settings)$/);assert.equal(await mongoose.connection.db.listCollections({name}).hasNext(),false);await mongoose.connection.db.createCollection(name);created.push(name);}
    const scoped=models.map((Model,index)=>mongoose.connection.model('RetryTest'+kinds[index]+suffix,Model.schema.clone(),names[index]));
    for(const Model of scoped)await Model.createIndexes();
    const [registrations,payments,deliveries,counter,settings]=scoped;
    const methods=[['findById','findOne','findOneAndUpdate','create','updateOne'],['findOne','find','create'],['updateOne'],['findOneAndUpdate'],['findOne']];
    for(let index=0;index<models.length;index++)for(const method of methods[index])t.mock.method(models[index],method,(...args)=>scoped[index][method](...args));
    t.mock.method(Student,'create',async()=>{throw Error('A payment retry must never create a second student');});
    t.mock.method(AuditLog,'create',async()=>[]);
    const profile={name:'Synthetic Retry Student',dateOfBirth:'2014-01-02',fatherName:'Synthetic Father',motherName:'Synthetic Mother',fatherOccupation:'Teacher',motherOccupation:'Teacher',fatherMobile:'9876543210',parentMobile:'9876543210',gender:'Female',className:'11',subject:'Commerce',schoolName:'Synthetic School',board:'CBSE',mobile:'9123456789',email:'synthetic@example.test',state:'Madhya Pradesh',district:'Khargone',city:'Khargone',address:'Synthetic test address',pinCode:'451001'},raw=randomBytes(32).toString('base64url');
    const reg=await registrations.create({registrationId:'BKG-7M4K2P8R',checkoutReference:'BKG-7M4K2P8R',numberAfterPayment:true,studentId:new mongoose.Types.ObjectId(),profile,fingerprint:fingerprint(profile),nameKey:normalizeName(profile.name),schoolKey:normalizeName(profile.schoolName),accessTokenHash:tokenHash(raw),idempotencyKey:randomUUID(),consentAt:new Date(),paymentStatus:'PAYMENT_FAILED',amountPaise:10000,orderId:'order_Saved1234',orderState:'ready',credentialsAfterPayment:true});
    await counter.create({_id:'talent-search',value:0});await settings.create({key:'talent-search',registrationOpen:true,paymentHold:false,feePaise:10000});
    const origin='https://example.test',order={id:reg.orderId,receipt:reg.registrationId,amount:10000,currency:'INR',status:'attempted'},payment={id:'pay_Captured1234',order_id:order.id,amount:10000,currency:'INR',status:'captured',captured:true,amount_refunded:0,method:'upi'},config={origins:[origin],nodeEnv:'test',databaseReady:()=>true,jwtSecret:randomBytes(48).toString('hex'),talent:{fileKey:randomBytes(32).toString('hex'),keyId:'rzp_test_synthetic',keySecret:'synthetic-secret'}};
    const gateway={fetchOrder:async()=>order,createOrder:async()=>{throw Error('The existing order must be reused');},fetchPayment:async()=>payment,orderPayments:async()=>({items:[payment]})};
    const client=request(createApp({...config,talentGateway:gateway})),base='/api/v1/public/talent';
    const submit=()=>client.post(base+'/registrations').set('Origin',origin).set('X-Registration-Token',randomBytes(32).toString('base64url')).set('Idempotency-Key',randomUUID()).field('details',JSON.stringify(profile)).field('consent','true');
    const response=await submit();assert.equal(response.status,200,JSON.stringify(response.body));assert.ok(response.body.data.checkout.accessToken);assert.equal(response.body.data.registration,undefined);
    const token=response.body.data.checkout.accessToken,call=(method,path,body)=>client[method](base+'/payment-retry'+path).set('Origin',origin).set('X-Registration-Token',token).send(body);
    assert.equal(await registrations.countDocuments(),1);assert.equal((await counter.findById('talent-search')).value,0);
    const first=await call('post','/order',{}),second=await call('post','/order',{});assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.data.order.id,order.id);assert.equal(second.body.data.order.id,order.id);
    const denied=await client.get(base+'/registrations/'+reg.registrationId).set('Origin',origin).set('X-Registration-Token',token);assert.equal(denied.status,404);
    const bad=await call('post','/verify',{razorpay_order_id:order.id,razorpay_payment_id:payment.id,razorpay_signature:'f'.repeat(64)});assert.equal(bad.status,400);assert.equal((await counter.findById('talent-search')).value,0);assert.equal(await payments.countDocuments(),0);
    const signature=createHmac('sha256',config.talent.keySecret).update(order.id+'|'+payment.id).digest('hex'),verified=await call('post','/verify',{razorpay_order_id:order.id,razorpay_payment_id:payment.id,razorpay_signature:signature});
    assert.equal(verified.status,200,JSON.stringify(verified.body));assert.equal(verified.body.data.registration.paymentStatus,'PAYMENT_SUCCESS');assert.equal(verified.body.data.registration.registrationId,undefined);assert.equal(verified.body.data.registration.profile,undefined);
    const current=await registrations.findById(reg._id).select('+accessTokenHash');assert.equal(current.profile.subject,'Commerce');assert.equal(current.registrationId,'BKG-000001');assert.equal(current.registrationSequence,1);assert.equal(current.accessTokenHash,tokenHash(raw));assert.deepEqual(current.profile.toObject(),reg.profile.toObject());
    assert.equal(await registrations.countDocuments(),1);assert.equal(await payments.countDocuments(),1);assert.equal(await deliveries.countDocuments({purpose:'credentials',status:'pending'}),1);
    assert.equal((await call('post','/order',{})).status,409);assert.equal((await call('post','/verify',{razorpay_order_id:order.id,razorpay_payment_id:payment.id,razorpay_signature:signature})).status,200);assert.equal((await counter.findById('talent-search')).value,1);assert.equal(await payments.countDocuments(),1);
  }finally{
    for(const name of created){assert.ok(names.includes(name));assert.match(name,/^security_retry_test_[a-f0-9]{32}_(registrations|payments|deliveries|counter|settings)$/);await mongoose.connection.db.collection(name).drop().catch(error=>{if(error.code!==26)throw error;});}
    await mongoose.disconnect();
  }
});
