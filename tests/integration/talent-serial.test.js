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
 const session=await mongoose.startSession();try{session.startTransaction();assert.equal((await reserveRegistrationNumber(session)).registrationSequence,3);await session.abortTransaction();}finally{await session.endSession();}
 await TalentSettings.updateOne({key:'talent-search'},{$set:{registrationOpen:true,paymentHold:true}});
 const app=createApp(config),applicants=Array.from({length:4},(_,index)=>({profile:{...profile,name:'Concurrent Student '+index},token:randomBytes(32).toString('base64url'),key:randomUUID()}));
 const submit=a=>request(app).post('/api/v1/public/talent/registrations').set('Origin',origin).set('X-Registration-Token',a.token).set('Idempotency-Key',a.key).field('details',JSON.stringify(a.profile)).field('consent','true');
 const replies=await Promise.all(applicants.map(submit));for(const r of replies)assert.equal(r.status,201,JSON.stringify(r.body));
 const numbers=replies.map(r=>r.body.data.registration.registrationSequence).sort((a,b)=>a-b);assert.deepEqual(numbers,[3,4,5,6]);
 assert.equal(new Set(replies.map(r=>r.body.data.registration.registrationId)).size,4);
 for(const r of replies){const reg=r.body.data.registration;assert.equal(reg.registrationId,'BKG-'+String(reg.registrationSequence).padStart(6,'0'));assert.equal((await request(app).get('/api/v1/public/talent/registrations/'+reg.registrationId)).status,404);}
 const replay=await submit(applicants[0]);assert.equal(replay.status,200);assert.equal(replay.body.data.registration.registrationId,replies[0].body.data.registration.registrationId);
 assert.equal((await TalentRegistrationCounter.findById('talent-search')).value,6);assert.equal(await TalentRegistration.countDocuments(),6);assert.equal(await Student.countDocuments(),6);
 for(const id of legacy)assert.ok(await TalentRegistration.exists({registrationId:id}));
 await initializeRegistrationNumbers();assert.equal((await TalentRegistrationCounter.findById('talent-search')).value,6);
});
