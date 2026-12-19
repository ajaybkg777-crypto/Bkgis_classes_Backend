import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac,randomBytes } from 'node:crypto';
import request from 'supertest';
import { validateProfile,fingerprint,settingsInput,validToken } from '../services/talentValidation.js';
import { signatureMatches,gatewayReady } from '../services/talentGateway.js';
import { createApp } from '../app.js';
import { talentFilter,canRegister,canPay } from '../routes/talentRoutes.js';
const profile={name:'Test Student',fatherName:'Test Father',fatherOccupation:'Teacher',fatherMobile:'9876543210',fatherEmail:'father@example.test',motherOccupation:'Teacher',motherMobile:'9123456789',motherEmail:'mother@example.test',motherName:'Test Mother',dateOfBirth:'2014-01-02',gender:'Female',className:'6',schoolName:'Test School',board:'CBSE',mobile:'9826763101',parentMobile:'9876543210',email:'test@example.test',state:'Madhya Pradesh',district:'Khargone',city:'Khargone',address:'Test address',pinCode:'451001'};
test('talent profiles validate every required field and reject query operators and malformed dates',()=>{
  assert.equal(validateProfile(profile).name,profile.name);
  for(const key of Object.keys(profile).filter(k=>!['parentMobile','fatherOccupation','fatherMobile','fatherEmail','motherOccupation','motherMobile','motherEmail'].includes(k))){const body={...profile};delete body[key];assert.throws(()=>validateProfile(body),{status:400},key);}
  for(const patch of [{name:{$ne:''}},{mobile:'1234567890'},{parentMobile:'9876'},{pinCode:'000000'},{email:'invalid'},{className:'0'},{gender:'invalid'},{dateOfBirth:'2014-02-30'},{dateOfBirth:'2099-01-01'},{amount:1}])assert.throws(()=>validateProfile({...profile,...patch}),{status:400});
  assert.equal(fingerprint(profile),fingerprint({...profile,name:' TEST   student '}));
  assert.notEqual(fingerprint(profile),fingerprint({...profile,parentMobile:'9123456789'}));
});
test('checkout and raw webhook signatures require exact HMAC bytes',()=>{
  const body=Buffer.from('{"payment":"x"}'),secret=randomBytes(32).toString('hex'),signature=createHmac('sha256',secret).update(body).digest('hex');
  assert.equal(signatureMatches(body,signature,secret),true);assert.equal(signatureMatches(Buffer.from('{ "payment":"x"}'),signature,secret),false);for(const s of ['',signature+'f','f'.repeat(64),'💥'.repeat(64)])assert.equal(signatureMatches(body,s,secret),false);
});
test('registration requires storage and an open schedule while payment is controlled independently',()=>{
  const config={keyId:'rzp_test_validkey',keySecret:'secret',webhookSecret:'hook',fileKey:'a'.repeat(64)};
  assert.equal(gatewayReady(config),true);assert.equal(gatewayReady({...config,keySecret:''}),false);
  assert.equal(canRegister({registrationOpen:true,paymentHold:false},config),true);
  assert.equal(canRegister({registrationOpen:true,paymentHold:true},config),true);
  assert.equal(canRegister({registrationOpen:true},config),true);
  assert.equal(canRegister({registrationOpen:true,paymentHold:true},{fileKey:'a'.repeat(64)}),true);
  assert.equal(canPay({registrationOpen:true,paymentHold:true},config),false);
  assert.equal(canPay({registrationOpen:false,paymentHold:false},config),true);
  assert.equal(canPay({paymentHold:false},{fileKey:'a'.repeat(64)}),false);
  assert.equal(canRegister({registrationOpen:false},config),false);
  assert.equal(canRegister({registrationOpen:true,paymentHold:false,registrationClosesAt:new Date(0)},config),false);
  assert.equal(canRegister({registrationOpen:true,paymentHold:false},{...config,fileKey:''}),false);
  for(const body of [{amountPaise:1},{registrationOpen:'true'},{classes:[]},{classes:['0']},{syllabus:[{className:'6',topics:{$ne:''}}]}])assert.throws(()=>settingsInput(body),{status:400});
});
test('talent filters reject objects, unknown statuses and invalid calendar dates',()=>{
  for(const q of [{q:{$ne:''}},{className:'0'},{paymentStatus:'approved'},{from:'2026-02-30'},{ids:'malicious'}])assert.throws(()=>talentFilter(q),{status:400});
  assert.equal(talentFilter({from:'2026-12-01'}).createdAt.$gte.toISOString(),'2026-11-30T18:30:00.000Z');
  assert.equal(talentFilter({q:'.*'}).$or[0]['profile.name'].$regex,'\\.\\*');
  assert.equal(validToken(randomBytes(32).toString('base64url')),true);
});
test('public registration cannot bypass closed database or trusted origin and admin routes require auth',async()=>{
  const app=createApp({origins:['http://127.0.0.1:5173'],databaseReady:()=>false});
  assert.equal((await request(app).get('/api/v1/public/talent/settings')).status,503);
  for(const endpoint of ['settings','dashboard','registrations','payments','duplicates','export'])assert.equal((await request(app).get('/api/v1/admin/talent/'+endpoint)).status,401);
  assert.equal((await request(app).post('/api/v1/talent/webhook').set('Content-Type','application/json').send('{"event":"payment.captured"}')).status,400);
});

test('SMTP diagnostics are never accessible without an admin session',async()=>{
 const app=createApp({origins:['https://bkgclasses.in']});
 assert.equal((await request(app).post('/api/v1/admin/talent/email-check').set('Origin','https://bkgclasses.in').send({})).status,401);
});

test('new registrations reuse the father contact without requiring a second guardian number',()=>{
 const {parentMobile,...singleContact}=profile;
 assert.equal(validateProfile(singleContact,{requireFamilyDetails:true}).parentMobile,profile.fatherMobile);
 assert.equal(validateProfile({...singleContact,parentMobile:''},{requireFamilyDetails:true}).parentMobile,profile.fatherMobile);
 assert.equal(validateProfile({...profile,parentMobile:'9123456789'}).parentMobile,'9123456789');
});

test('new registrations and eligible class settings accept only Classes 4 to 12',()=>{
 const classes=Array.from({length:9},(_,index)=>String(index+4));
 for(const className of classes){assert.equal(validateProfile({...profile,className,...(['11','12'].includes(className)?{subject:'Biology'}:{})}).className,className);assert.equal(talentFilter({className})['profile.className'],className);}
 assert.deepEqual(settingsInput({classes}).classes,classes);
 for(const className of ['0','1','2','3','13','1st']){assert.throws(()=>validateProfile({...profile,className}),{status:400});assert.throws(()=>settingsInput({classes:[className]}),{status:400});}
 for(const className of ['1','2','3']){assert.equal(validateProfile({...profile,className},{allowLegacyClass:true}).className,className);assert.equal(talentFilter({className})['profile.className'],className);}
});
test('Classes 11 and 12 require an allowed subject; lower classes cannot retain a stale subject',()=>{
 for(const className of ['11','12']){
  for(const subject of ['Biology','Mathematics','Commerce'])assert.equal(validateProfile({...profile,className,subject}).subject,subject);
  for(const subject of [undefined,'','Arts',{$ne:''}])assert.throws(()=>validateProfile({...profile,className,subject}),e=>e.status===400&&!!e.fields.subject);
 }
 assert.equal(validateProfile({...profile,className:'10',subject:'Biology'}).subject,'');
 assert.equal(validateProfile(profile).subject,'');
 for(const subject of ['Biology','Mathematics','Commerce'])assert.equal(talentFilter({subject})['profile.subject'],subject);
 for(const subject of ['Arts',{$ne:''}])assert.throws(()=>talentFilter({subject}),{status:400});
});

test('new registration needs one parent contact and one email only',()=>{const body={...profile};for(const key of ['parentMobile','motherMobile','fatherEmail','motherEmail'])delete body[key];const valid=validateProfile(body,{requireFamilyDetails:true});assert.equal(valid.parentMobile,body.fatherMobile);assert.equal(valid.email,body.email);assert.equal(valid.motherMobile,undefined);assert.throws(()=>validateProfile({...body,fatherMobile:''},{requireFamilyDetails:true}),{status:400});});
