import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomBytes,randomUUID } from 'node:crypto';
import { TalentRegistration,TalentDelivery } from '../../models/TalentExam.js';
import { queuePaymentRecovery,consumePaymentRecovery } from '../../services/talentRecovery.js';
import { deliverTalentNotifications } from '../../services/talentNotifications.js';
import { fingerprint,tokenHash,normalizeName } from '../../services/talentValidation.js';

test('recovery works across database transactions, concurrent requests, email delivery and one-time use',{skip:!process.env.TEST_MONGODB_URI,timeout:60000},async t=>{
  const suffix=randomBytes(16).toString('hex'),names=['registrations','deliveries'].map(kind=>'security_recovery_test_'+suffix+'_'+kind),created=[];
  try{
    mongoose.set('sanitizeFilter',true);mongoose.set('strictQuery',true);
    await mongoose.connect(process.env.TEST_MONGODB_URI,{serverSelectionTimeoutMS:10000,autoIndex:false,autoCreate:false});
    for(const name of names){assert.match(name,/^security_recovery_test_[a-f0-9]{32}_(registrations|deliveries)$/);assert.equal(await mongoose.connection.db.listCollections({name}).hasNext(),false);await mongoose.connection.db.createCollection(name);created.push(name);}
    const registrations=mongoose.connection.model('RecoveryRegistration'+suffix,TalentRegistration.schema.clone(),names[0]),deliveries=mongoose.connection.model('RecoveryDelivery'+suffix,TalentDelivery.schema.clone(),names[1]);
    await registrations.createIndexes();await deliveries.createIndexes();
    for(const method of ['findOneAndUpdate','findById','updateMany'])t.mock.method(TalentRegistration,method,(...args)=>registrations[method](...args));
    for(const method of ['create','findOneAndUpdate','updateMany','updateOne'])t.mock.method(TalentDelivery,method,(...args)=>deliveries[method](...args));
    const profile={name:'Synthetic Recovery Student',dateOfBirth:'2014-01-02',fatherName:'Synthetic Father',motherName:'Synthetic Mother',fatherMobile:'9876543210',parentMobile:'9876543210',gender:'Female',className:'6',schoolName:'Synthetic School',board:'CBSE',mobile:'9123456789',email:'synthetic@example.test',state:'Madhya Pradesh',district:'Khargone',city:'Khargone',address:'Synthetic test address',pinCode:'451001'},oldToken=randomBytes(32).toString('base64url');
    const row=await registrations.create({registrationId:'BKG-7M4K2P8R',studentId:new mongoose.Types.ObjectId(),numberAfterPayment:true,profile,fingerprint:fingerprint(profile),nameKey:normalizeName(profile.name),schoolKey:normalizeName(profile.schoolName),accessTokenHash:tokenHash(oldToken),idempotencyKey:randomUUID(),consentAt:new Date(),paymentStatus:'PAYMENT_FAILED',amountPaise:10000});
    const config={fileKey:randomBytes(32).toString('hex'),emailProvider:'brevo',brevoUser:'synthetic',brevoKey:'synthetic',emailFrom:'synthetic@example.test',publicSiteUrl:'https://example.test'},identity={name:profile.name,dateOfBirth:profile.dateOfBirth,fatherMobile:profile.fatherMobile,email:profile.email};
    await queuePaymentRecovery({...identity,email:'other@example.test'},config);assert.equal(await deliveries.countDocuments(),0);
    await Promise.all(Array.from({length:4},()=>queuePaymentRecovery(identity,config)));assert.equal(await deliveries.countDocuments(),1);assert.equal(await registrations.countDocuments(),1);
    let email;
    await deliverTalentNotifications(config,()=>{throw Error('No real provider calls allowed');},async(_config,message)=>{email=message;return {providerId:'synthetic'};});
    assert.equal(email.to,profile.email);assert.ok(!email.subject.includes('confirmed'));assert.equal((await deliveries.findOne()).status,'provider_accepted');
    assert.equal((await deliveries.findOne().select('+recoveryTokenCiphertext')).recoveryTokenCiphertext,undefined);
    const token=new URL(email.actionUrl).hash.slice('#token='.length);assert.match(token,/^[A-Za-z0-9_-]{43}$/);
    assert.equal((await registrations.findById(row._id).select('+accessTokenHash')).accessTokenHash,tokenHash(oldToken));
    const results=await Promise.allSettled([consumePaymentRecovery({token}),consumePaymentRecovery({token})]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    const access=results.find(result=>result.status==='fulfilled').value,current=await registrations.findById(row._id).select('+accessTokenHash +paymentRecoveryHash');
    assert.equal(current.accessTokenHash,tokenHash(access.accessToken));assert.notEqual(current.accessTokenHash,tokenHash(oldToken));assert.equal(current.paymentRecoveryHash,undefined);assert.equal(current.paymentStatus,'PAYMENT_FAILED');assert.equal(current.registrationSequence,undefined);assert.equal(current.registrationId,row.registrationId);assert.equal(current.registrationStatus,'FORM_SUBMITTED');
    assert.equal(await registrations.countDocuments(),1);assert.equal(await deliveries.countDocuments(),1);
  }finally{
    for(const name of created){assert.ok(names.includes(name));assert.match(name,/^security_recovery_test_[a-f0-9]{32}_(registrations|deliveries)$/);await mongoose.connection.db.collection(name).drop().catch(error=>{if(error.code!==26)throw error;});}
    await mongoose.disconnect();
  }
});
