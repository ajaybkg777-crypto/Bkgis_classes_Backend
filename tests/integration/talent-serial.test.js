import {syncTalentPayment} from '../../services/talentPayments.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import {createApp} from '../../app.js';
import {initializeTalent} from '../../routes/talentRoutes.js';
import {TalentRegistration,TalentRegistrationCounter,TalentSettings} from '../../models/TalentExam.js';
import {Student} from '../../models/Institute.js';
import {initializeRegistrationNumbers,reserveRegistrationNumber} from '../../services/talentRegistrationNumbers.js';
import {createRegistrationId} from '../../services/talentIdentifiers.js';
import {fingerprint,tokenHash} from '../../services/talentValidation.js';
import {dropTalentTestDatabase} from '../../utils/dropTalentTestDatabase.js';

test('serial numbers stay unique under concurrent submissions, roll back safely and preserve legacy IDs',{timeout:120000},async t=>{
 const dbName='bkg_talent_test_'+randomBytes(8).toString('hex');
 t.after(async()=>{try{if(mongoose.connection.readyState===1&&mongoose.connection.name===dbName)await dropTalentTestDatabase(mongoose.connection,dbName);}finally{await mongoose.disconnect();}});
 mongoose.set('sanitizeFilter',true);await mongoose.connect(process.env.TEST_MONGODB_URI,{dbName,serverSelectionTimeoutMS:8000});await initializeTalent();
 const origin='http://127.0.0.1:5173',config={origins:[origin],databaseReady:()=>true,nodeEnv:'test',jwtSecret:randomBytes(48).toString('hex'),talent:{fileKey:randomBytes(32).toString('hex')}};
 const profile={name:'Synthetic Student',fatherName:'Synthetic Father',motherName:'Synthetic Mother',fatherOccupation:'Teacher',fatherMobile:'9876543210',fatherEmail:'',motherOccupation:'Teacher',motherMobile:'9123456789',motherEmail:'',dateOfBirth:'2014-01-02',gender:'Female',className:'6',schoolName:'Test School',board:'CBSE',mobile:'9826763101',parentMobile:'9876543210',email:'student@example.test',state:'MP',district:'Khargone',city:'Khargone',address:'Test-only address',pinCode:'451001'};
 const legacy=[];
 for(let index=0;index<2;index++){
  const p={...profile,name:'Legacy student '+index},student=await Student.create({name:p.name,email:p.email,mobile:p.mobile,source:'talent',status:'inactive'}),registrationId=createRegistrationId();legacy.push(registrationId);
  await TalentRegistration.create({registrationId,studentId:student._id,profile:p,fingerprint:fingerprint(p),nameKey:p.name.toLowerCase(),schoolKey:'test school',accessTokenHash:tokenHash(randomBytes(32).toString('base64url')),idempotencyKey:randomUUID(),consentAt:new Date()});
 }
 await initializeRegistrationNumbers();
 const session=await mongoose.startSession();try{session.startTransaction();assert.equal((await reserveRegistrationNumber(session)).registrationSequence,1);await session.abortTransaction();}finally{await session.endSession();}
 await TalentSettings.updateOne({key:'talent-search'},{$set:{registrationOpen:true,paymentHold:true}});
 const app=createApp(config),applicants=Array.from({length:4},(_,index)=>({profile:{...profile,name:'Concurrent Student '+index},token:randomBytes(32).toString('base64url'),key:randomUUID()}));
 const submit=a=>request(app).post('/api/v1/public/talent/registrations').set('Origin',origin).set('X-Registration-Token',a.token).set('Idempotency-Key',a.key).field('details',JSON.stringify(a.profile)).field('consent','true');
 const replies=await Promise.all(applicants.map(submit));for(const r of replies)assert.equal(r.status,201,JSON.stringify(r.body));
 for(const reply of replies)assert.equal(reply.body.data.registration.registrationSequence,undefined);
 assert.equal((await TalentRegistrationCounter.findById('talent-search')).value,0);
 const gatewayRows=[];for(let i=0;i<replies.length;i++){const ref=replies[i].body.data.registration.registrationId,orderId='order_serial'+i;await TalentRegistration.updateOne({registrationId:ref},{$set:{orderId,orderState:'ready'}});gatewayRows.push({ref,orderId,id:'pay_serial'+i,amount:replies[i].body.data.registration.amountPaise});}
 const gateway={fetchOrder:async id=>{const r=gatewayRows.find(x=>x.orderId===id);return {id,receipt:r.ref,amount:r.amount,currency:'INR'};},fetchPayment:async id=>{const r=gatewayRows.find(x=>x.id===id);return{id,order_id:r.orderId,amount:r.amount,currency:'INR',status:'captured',captured:true,method:'upi'};}};
 await Promise.all(gatewayRows.map(r=>syncTalentPayment(r.id,gateway)));
 const saved=await TalentRegistration.find({numberAfterPayment:true}).sort({registrationSequence:1});assert.deepEqual(saved.map(r=>r.registrationSequence),[1,2,3,4]);assert.deepEqual(saved.map(r=>r.registrationId),['BKG-000001','BKG-000002','BKG-000003','BKG-000004']);
 await syncTalentPayment(gatewayRows[0].id,gateway);assert.equal((await TalentRegistrationCounter.findById('talent-search')).value,4);
 for(let i=0;i<replies.length;i++){const ref=gatewayRows[i].ref;assert.equal((await request(app).get('/api/v1/public/talent/registrations/'+ref)).status,404);const own=await request(app).get('/api/v1/public/talent/registrations/'+ref).set('X-Registration-Token',applicants[i].token);assert.equal(own.status,200);assert.match(own.body.data.registration.registrationId,/^BKG-00000[1-4]$/);}
 const replay=await submit(applicants[0]);assert.equal(replay.status,200);assert.ok(saved.some(r=>r.registrationId===replay.body.data.registration.registrationId));
 for(const id of legacy)assert.ok(await TalentRegistration.exists({registrationId:id}));
 await initializeRegistrationNumbers();assert.equal((await TalentRegistrationCounter.findById('talent-search')).value,4);

});
