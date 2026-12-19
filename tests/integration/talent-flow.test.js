import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID,createHmac } from 'node:crypto';
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createApp } from '../../app.js';
import { initializeTalent } from '../../routes/talentRoutes.js';
import { TalentRegistration,TalentPayment,TalentSettings,TalentDelivery,TalentWebhookEvent,TALENT_FEE } from '../../models/TalentExam.js';
import { AdminUser } from '../../models/AdminUser.js';
import { AuditLog } from '../../models/Content.js';
import { Student,Payment } from '../../models/Institute.js';
import { removeTalentFiles } from '../../services/talentFiles.js';
import { deliverTalentNotifications } from '../../services/talentNotifications.js';
import { migrateLegacyCollections } from '../../services/legacyCollections.js';
import { AdmitCard,ExamAttendance } from '../../models/OfflineExam.js';
import {dropTalentTestDatabase} from '../../utils/dropTalentTestDatabase.js';
const origin='http://127.0.0.1:5173',adminOrigin='http://127.0.0.1:5174';
function binaryResponse(response,done){const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>done(null,Buffer.concat(chunks)));response.on('error',done);}
const profile={name:'Integration Student',fatherName:'Integration Father',fatherOccupation:'Teacher',fatherMobile:'9876543210',fatherEmail:'father@example.test',motherOccupation:'Teacher',motherMobile:'9123456789',motherEmail:'mother@example.test',motherName:'Integration Mother',dateOfBirth:'2014-01-02',gender:'Female',className:'6',schoolName:'Integration School',board:'CBSE',mobile:'9826763101',parentMobile:'9876543210',email:'student@example.test',state:'Madhya Pradesh',district:'Khargone',city:'Khargone',address:'Integration-only address',pinCode:'451001'};
test('talent registration, secure gateway lifecycle, admin reports and notification truthfulness',{timeout:180000},async t=>{
  const dbName='bkg_talent_test_'+randomBytes(8).toString('hex');mongoose.set('sanitizeFilter',true);mongoose.set('strictQuery',true);
  t.after(async()=>{try{if(mongoose.connection.readyState===1&&mongoose.connection.name===dbName){for(const reg of await TalentRegistration.find().lean())await removeTalentFiles(reg.documents);await dropTalentTestDatabase(mongoose.connection,dbName);}}finally{await mongoose.disconnect();}});
  await mongoose.connect(process.env.TEST_MONGODB_URI||'mongodb://127.0.0.1:27017',{dbName,serverSelectionTimeoutMS:5000});await initializeTalent();
  const password='integration-only-admin-password',hash=await bcrypt.hash(password,12);
  const oldId=new mongoose.Types.ObjectId();await mongoose.connection.db.collection('adminusers').insertOne({_id:oldId,name:'Legacy Admin',email:'legacy@example.test',role:'super_admin',passwordHash:hash,active:true,tokenVersion:0});await migrateLegacyCollections();assert.equal(String((await AdminUser.findOne({email:'legacy@example.test'}))._id),String(oldId));
  await AdminUser.create({name:'Admission manager',email:'admission@example.test',passwordHash:hash,role:'admission_manager'});
  const orders=new Map(),payments=new Map();let createCalls=0,simulateOrderTimeout=false;
  const gateway={createOrder:async body=>{createCalls++;const order={...body,id:'order_'+randomBytes(8).toString('hex'),status:'created'};orders.set(order.id,order);if(simulateOrderTimeout){simulateOrderTimeout=false;throw new Error('simulated provider timeout after create');}return structuredClone(order);},fetchOrder:async id=>structuredClone(orders.get(id)),findOrder:async receipt=>[...orders.values()].filter(o=>o.receipt===receipt),fetchPayment:async id=>structuredClone(payments.get(id)),orderPayments:async id=>({items:[...payments.values()].filter(p=>p.order_id===id)})};
  const config={origins:[origin,adminOrigin],jwtSecret:randomBytes(48).toString('hex'),nodeEnv:'test',talent:{keyId:'rzp_test_integration',keySecret:randomBytes(32).toString('hex'),webhookSecret:randomBytes(32).toString('hex'),fileKey:randomBytes(32).toString('hex')},talentGateway:gateway};
  const app=createApp(config),admin=request.agent(app),publicClient=request(app);
  const login=await admin.post('/api/v1/auth/login').set('Origin',adminOrigin).send({email:'legacy@example.test',password});assert.equal(login.status,200);const csrf=login.body.data.csrfToken;
  const adminWrite=(method,path,body)=>admin[method]('/api/v1/admin/talent/'+path).set('Origin',adminOrigin).set('X-CSRF-Token',csrf).send(body);
  const photo=await sharp({create:{width:80,height:100,channels:3,background:'#ABCDEF'}}).png().toBuffer();
  let token=randomBytes(32).toString('base64url'),idempotency=randomUUID(),id,orderId,studentPassword,studentSession;
  function submit(details=profile,access=token,key=idempotency,image=photo){const req=publicClient.post('/api/v1/public/talent/registrations').set('Origin',origin).set('X-Registration-Token',access).set('Idempotency-Key',key).field('details',JSON.stringify(details)).field('consent','true');return image?req.attach('photograph',image,'student.png'):req;}

  const pub=(method,suffix='',body={})=>publicClient[method]('/api/v1/public/talent/registrations/'+id+suffix).set('Origin',origin).set('X-Registration-Token',token).send(body);
  function payment(status='captured',overrides={}){const row={id:'pay_'+randomBytes(8).toString('hex'),order_id:orderId,amount:TALENT_FEE,currency:'INR',status,captured:status==='captured',method:'upi',amount_refunded:0,created_at:Math.floor(Date.now()/1000),...overrides};payments.set(row.id,row);return row;}
  async function webhook(event,p,eventId=randomUUID()){const payload={event,payload:event.startsWith('refund.')?{refund:{entity:{payment_id:p.id}}}:{payment:{entity:p}}},raw=JSON.stringify(payload);return publicClient.post('/api/v1/talent/webhook').set('Content-Type','application/json').set('X-Razorpay-Signature',createHmac('sha256',config.talent.webhookSecret).update(raw).digest('hex')).set('X-Razorpay-Event-Id',eventId).send(raw);}
  await t.test('settings are editable but opening registration validates prerequisites and CSRF',async()=>{
    assert.equal((await submit()).status,409);assert.equal((await admin.put('/api/v1/admin/talent/settings').set('Origin',adminOrigin).send({})).status,403);
    let settings=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
    const held=await adminWrite('put','settings',{settings:{registrationOpen:true,paymentHold:true,feePaise:10000},version:settings.version});assert.equal(held.status,200,JSON.stringify(held.body));
    config.talent.keyId='';
    assert.equal((await publicClient.get('/api/v1/public/talent/settings')).body.data.acceptingRegistrations,true);
    assert.equal((await adminWrite('put','settings',{settings:{paymentHold:false},version:held.body.data.settings.version})).status,400);
  });
  await t.test('live activation permits an unpublished schedule; content saves and gateway checks stay protected',async()=>{
    const original={...config.talent},findOrder=gateway.findOrder;
    try{
      config.talent.keyId='rzp_live_integration';
      let settings=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
      const enabled=await adminWrite('put','settings',{settings:{paymentHold:false,examDate:null,registrationClosesAt:null,syllabus:[],pattern:''},version:settings.version});
      assert.equal(enabled.status,200,JSON.stringify(enabled.body));settings=enabled.body.data.settings;
      const edited=await adminWrite('put','settings',{settings:{title:'BKG Talent Search Examination',paymentHold:false},version:settings.version});assert.equal(edited.status,200,JSON.stringify(edited.body));
      assert.equal((await adminWrite('put','settings',{settings:{instructions:'Stale editor'},version:settings.version})).status,409);
      assert.equal((await publicClient.post('/api/v1/admin/talent/payment-check').send({})).status,401);
      assert.equal((await admin.post('/api/v1/admin/talent/payment-check').set('Origin',adminOrigin).send({})).status,403);
      assert.equal((await adminWrite('post','payment-check',{keySecret:'not-accepted'})).status,400);
      const checked=await adminWrite('post','payment-check',{});assert.equal(checked.status,200);assert.equal(checked.body.data.mode,'live');assert.equal(createCalls,0);
      config.talent.keySecret='';
      const content=await adminWrite('put','settings',{settings:{instructions:'Editable while provider configuration is unavailable',paymentHold:false},version:edited.body.data.settings.version});assert.equal(content.status,200,JSON.stringify(content.body));
      const paused=await adminWrite('put','settings',{settings:{paymentHold:true},version:content.body.data.settings.version});assert.equal(paused.status,200);
      assert.equal((await adminWrite('put','settings',{settings:{paymentHold:false},version:paused.body.data.settings.version})).status,400);
      config.talent.keySecret=original.keySecret;
      gateway.findOrder=async()=>{throw Object.assign(new Error('Payment credentials could not be authenticated'),{status:401,code:'GATEWAY_AUTH_FAILED'});};
      assert.equal((await adminWrite('put','settings',{settings:{paymentHold:false},version:paused.body.data.settings.version})).status,502);
      assert.equal((await admin.get('/api/v1/admin/talent/settings')).body.data.settings.paymentHold,true);
      assert.equal(createCalls,0);
    }finally{Object.assign(config.talent,original);gateway.findOrder=findOrder;}
  });
  await t.test('admin fee changes are versioned and validate money input',async()=>{
    const before=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
    assert.equal((await adminWrite('patch','settings/fee',{feePaise:1,version:before.version})).status,400);
    const changed=await adminWrite('patch','settings/fee',{feePaise:100,version:before.version});assert.equal(changed.status,200,JSON.stringify(changed.body));
    assert.equal((await publicClient.get('/api/v1/public/talent/settings')).body.data.settings.feePaise,100);
    assert.equal((await adminWrite('patch','settings/fee',{feePaise:10000,version:before.version})).status,409);
    assert.equal((await adminWrite('patch','settings/fee',{feePaise:10000,version:changed.body.data.settings.version})).status,200);
  });
  await t.test('student form persists once, private documents are encrypted and duplicate records are blocked',async()=>{
    assert.equal((await submit({...profile,className:'3'})).status,400);
    assert.equal((await submit({...profile,mobile:'123'})).status,400);
    assert.equal((await submit(profile,token,randomUUID(),Buffer.from('<svg/>'))).status,400);
    const response=await submit();assert.equal(response.status,201,JSON.stringify(response.body));id=response.body.data.registration.registrationId;assert.equal(response.body.data.credentials,undefined);assert.match(id,/^BKG-[A-HJ-NP-Z2-9]{8}$/);assert.equal(response.body.data.registration.registrationSequence,undefined);
    assert.equal((await submit()).body.data.registration.registrationId,id);
    const retry=await submit(profile,randomBytes(32).toString('base64url'),randomUUID());assert.equal(retry.status,200);assert.ok(retry.body.data.checkout.accessToken);assert.equal(retry.body.data.registration,undefined);
    assert.equal(await TalentRegistration.countDocuments(),1);assert.equal(await Student.countDocuments({source:'talent'}),1);
    assert.equal((await publicClient.get('/api/v1/public/talent/registrations/'+id)).status,404);
    const reg=await TalentRegistration.findOne({registrationId:id}).select('+accessTokenHash');assert.notEqual(reg.accessTokenHash,token);
    const bytes=await readFile(new URL('../../uploads/private/talent/'+reg.documents[0].diskName,import.meta.url));assert.notEqual(bytes.subarray(0,4).toString('ascii'),'RIFF');
    const downloaded=await pub('get','/documents/'+reg.documents[0].id);assert.equal(downloaded.status,200);assert.equal(downloaded.headers['content-type'],'image/webp');assert.match(downloaded.headers['content-disposition'],/attachment/);
    assert.equal((await pub('get','/receipt')).status,402);
    assert.equal((await pub('post','/credentials')).status,402);assert.equal(await TalentDelivery.countDocuments(),0);
    assert.equal((await adminWrite('post','registrations/'+id+'/retry-login-email',{})).status,409);
  });
  await t.test('server owns fee and retries reuse the same gateway order',async()=>{
    const heldOrder=await pub('post','/order');assert.equal(heldOrder.status,409);assert.equal(heldOrder.body.error.code,'PAYMENT_ON_HOLD');assert.equal(createCalls,0);
    assert.equal((await pub('get')).body.data.registration.registrationStatus,'FORM_SUBMITTED');assert.equal((await pub('get')).body.data.paymentOnHold,true);
    config.talent.keyId='rzp_test_integration';
    const settings=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
    const saved=await adminWrite('put','settings',{settings:{paymentHold:false,examDate:new Date(Date.now()+86400000*10).toISOString(),registrationClosesAt:new Date(Date.now()+86400000*5).toISOString(),pattern:'Integration test pattern',instructions:'Integration-only instructions',syllabus:[{className:'Class 6',topics:'Integration syllabus'}]},version:settings.version});assert.equal(saved.status,200,JSON.stringify(saved.body));
    assert.equal((await pub('post','/order',{amount:1})).status,400);
    const order=await pub('post','/order');assert.equal(order.status,200);orderId=order.body.data.order.id;assert.equal(order.body.data.order.amount,10000);
    assert.equal((await pub('post','/verify',{})).status,400);
    const repeat=await pub('post','/order');assert.equal(repeat.body.data.order.id,orderId);assert.equal(createCalls,1);
    assert.equal((await pub('post','/verify',{razorpay_order_id:orderId,razorpay_payment_id:'pay_fake123',razorpay_signature:'f'.repeat(64)})).status,400);
  });
  let captured;
  await t.test('failed and authorized payments do not confirm; only verified captured payment confirms',async()=>{
    const failed=payment('failed');assert.equal((await webhook('payment.failed',failed)).status,200);assert.equal((await pub('get')).body.data.registration.paymentStatus,'PAYMENT_FAILED');
    const authorized=payment('authorized');assert.equal((await webhook('payment.authorized',authorized)).status,200);assert.equal((await pub('get')).body.data.registration.registrationStatus,'FORM_SUBMITTED');
    captured=payment();const signature=createHmac('sha256',config.talent.keySecret).update(orderId+'|'+captured.id).digest('hex');const verified=await pub('post','/verify',{razorpay_order_id:orderId,razorpay_payment_id:captured.id,razorpay_signature:signature});assert.equal(verified.status,200,JSON.stringify(verified.body));assert.equal(verified.body.data.registration.registrationStatus,'REGISTRATION_CONFIRMED');const privateReference=id;id=verified.body.data.registration.registrationId;assert.equal(id,'BKG-000001');assert.equal((await publicClient.get('/api/v1/public/talent/registrations/'+privateReference).set('X-Registration-Token',token)).status,200);
    const details=await pub('post','/credentials');assert.equal(details.status,200,JSON.stringify(details.body));studentPassword=details.body.data.credentials.password;assert.equal(studentPassword.length,10);
    assert.equal(details.body.data.credentials.registrationId,id);
    assert.equal(await TalentDelivery.countDocuments(),1);assert.equal((await pub('post','/order')).status,409);
  });
  await t.test('student password login grants only a short-lived private student session and never exposes stored secrets',async()=>{
    const bad=await publicClient.post('/api/v1/public/talent/login').set('Origin',origin).send({registrationId:id,password:'incorrect-password'});assert.equal(bad.status,401);
    const response=await publicClient.post('/api/v1/public/talent/login').set('Origin',origin).send({registrationId:id,password:studentPassword});assert.equal(response.status,200,JSON.stringify(response.body));studentSession=response.body.data.accessToken;assert.equal(response.body.data.expiresIn,3600);
    const own=await publicClient.get('/api/v1/public/talent/registrations/'+id).set('X-Registration-Token',studentSession);assert.equal(own.status,200);assert.equal(own.body.data.registration.profile.fatherOccupation,'Teacher');assert.equal(own.body.data.registration.passwordHash,undefined);assert.equal(own.body.data.registration.credentialCiphertext,undefined);
    assert.equal((await publicClient.get('/api/v1/public/talent/registrations/BKG-TSE-00000000000000').set('X-Registration-Token',studentSession)).status,404);
    assert.equal((await publicClient.get('/api/v1/public/talent/registrations/'+id).set('X-Registration-Token',studentSession.slice(0,-3)+'bad')).status,404);
    assert.equal((await publicClient.get('/api/v1/admin/talent/registrations').set('X-Registration-Token',studentSession)).status,401);
    const stored=await TalentRegistration.findOne({registrationId:id}).select('+passwordHash +credentialCiphertext');assert.notEqual(stored.passwordHash,studentPassword);assert.ok(!stored.credentialCiphertext.includes(studentPassword));
  });
  await t.test('webhooks validate raw signatures, tolerate duplicates and never downgrade captured payments',async()=>{
    const raw=JSON.stringify({event:'payment.failed',payload:{payment:{entity:captured}}});assert.equal((await publicClient.post('/api/v1/talent/webhook').set('Content-Type','application/json').set('X-Razorpay-Signature','f'.repeat(64)).send(raw)).status,400);
    const eventId=randomUUID();assert.equal((await webhook('payment.captured',captured,eventId)).status,200);assert.equal((await webhook('payment.captured',captured,eventId)).status,200);assert.equal(await TalentPayment.countDocuments({kind:'talent',gatewayPaymentId:captured.id}),1);
    payments.set(captured.id,{...captured,status:'failed',captured:false});assert.equal((await webhook('payment.failed',{...captured,status:'failed'})).status,200);assert.equal((await pub('get')).body.data.registration.paymentStatus,'PAYMENT_SUCCESS');payments.set(captured.id,captured);
    assert.equal(await TalentDelivery.countDocuments(),1);assert.ok(await TalentWebhookEvent.countDocuments({status:'processed'}));
  });
  await t.test('admin sees all details, gateway revenue, filtered Excel sheets and PDF receipt',async()=>{
    const dashboard=(await admin.get('/api/v1/admin/talent/dashboard')).body.data;assert.equal(dashboard.totals.registrations,1);assert.equal(dashboard.totals.totalRevenuePaise,10000);assert.equal(dashboard.classWise[0].registrations,1);
    const report=await admin.get('/api/v1/admin/talent/export?className=6').buffer(true).parse(binaryResponse);assert.equal(report.status,200);const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(report.body);assert.deepEqual(workbook.worksheets.map(s=>s.name),['All Registrations','Successful Payments','Pending Payments','Failed Payments','Class-wise Report','Revenue Summary','School-wise Registration','Daily Registration Report','Monthly Registration Report']);assert.equal(workbook.getWorksheet('All Registrations').getCell('C7').value,id);assert.equal(workbook.getWorksheet('All Registrations').getCell('W7').value,100);assert.equal(workbook.getWorksheet('Revenue Summary').getCell('C9').value.result,100);
    const receipt=await pub('get','/receipt').buffer(true).parse(binaryResponse);assert.equal(receipt.status,200);assert.equal(receipt.body.subarray(0,4).toString(),'%PDF');
    const output=new URL('../../../.test-artifacts/talent/',import.meta.url);await mkdir(output,{recursive:true});await writeFile(new URL('verified-receipt.pdf',output),receipt.body);await writeFile(new URL('verified-report.xlsx',output),report.body);
    const list=await admin.get('/api/v1/admin/talent/registrations?q=Integration&district=Khargone&className=6');assert.equal(list.body.data.total,1);
    assert.equal((await admin.get('/api/v1/admin/manage/students')).body.data.total,0);assert.equal((await admin.get('/api/v1/admin/manage/payments')).body.data.total,0);
  });
  await t.test('student edits are versioned/audited, and admission managers cannot access talent records',async()=>{
    const current=(await pub('get')).body.data.registration;
    const updated=await adminWrite('patch','registrations/'+id,{profile:{...profile,city:'Updated City'},revision:current.revision});assert.equal(updated.status,200);assert.equal(updated.body.data.registration.profile.city,'Updated City');assert.ok(await AuditLog.exists({action:'talent-student-edit',recordId:id}));
    assert.equal((await adminWrite('patch','registrations/'+id,{profile,revision:current.revision})).status,409);
    await TalentRegistration.updateOne({registrationId:id},{$set:{'profile.className':'2'}});
    const legacy=(await pub('get')).body.data.registration;
    const retained=await adminWrite('patch','registrations/'+id,{profile:{...profile,className:'2'},revision:legacy.revision});assert.equal(retained.status,200,JSON.stringify(retained.body));
    const restored=await adminWrite('patch','registrations/'+id,{profile,revision:retained.body.data.registration.revision});assert.equal(restored.status,200,JSON.stringify(restored.body));
    const admission=request.agent(app);assert.equal((await admission.post('/api/v1/auth/login').set('Origin',adminOrigin).send({email:'admission@example.test',password})).status,200);assert.equal((await admission.get('/api/v1/admin/talent/registrations')).status,403);
  });
  await t.test('notification status is truthful without providers and supports audited resend',async()=>{
    await deliverTalentNotifications(config.talent);assert.equal(await TalentDelivery.countDocuments({status:'not_configured'}),1);assert.equal((await adminWrite('post','registrations/'+id+'/resend')).status,202);
    let calls=0;await deliverTalentNotifications({...config.talent,resendKey:'test',emailFrom:'test@example.test',twilioSid:'test',twilioToken:'test',twilioFrom:'+10000000000'},async url=>{calls++;return new Response(JSON.stringify(url.includes('resend')?{id:'provider_email_test'}:{sid:'provider_sms_test'}),{status:200});});assert.equal(calls,2);assert.equal(await TalentDelivery.countDocuments({status:'provider_accepted'}),2);
    assert.equal((await adminWrite('post','registrations/'+id+'/retry-login-email',{})).status,202);
    let loginEmail='';await deliverTalentNotifications({...config.talent,resendKey:'test',emailFrom:'test@example.test',publicSiteUrl:origin},async(_url,options)=>{loginEmail=JSON.parse(options.body).text;return new Response(JSON.stringify({id:'provider_credentials_test'}),{status:200});});assert.ok(loginEmail.includes(studentPassword));assert.ok(loginEmail.includes(id));assert.ok(loginEmail.includes('/talent-search/login'));assert.ok(!(await TalentRegistration.findOne({registrationId:id}).select('+credentialCiphertext')).credentialCiphertext);
    const displayed=await pub('post','/credentials');assert.equal(displayed.body.data.credentials.password,studentPassword);
    await TalentRegistration.updateOne({registrationId:id},{$set:{checkoutCredentialsExpiresAt:new Date(Date.now()-1000)}});assert.equal((await pub('post','/credentials')).body.data.credentials,null);
  });
  await t.test('offline centres, roll numbers, published private admit cards, exam-day attendance and results are secured and audited',async()=>{
    const original=await TalentSettings.findOne({key:'talent-search'}).lean();
    assert.equal((await publicClient.get('/api/v1/admin/talent/offline/students')).status,401);
    assert.equal((await admin.post('/api/v1/admin/talent/offline/centres').set('Origin',adminOrigin).send({name:'Test',address:'Test'})).status,403);
    const created=await adminWrite('post','offline/centres',{name:'Integration Examination Centre',address:'Test-only examination hall, Khargone'});assert.equal(created.status,201,JSON.stringify(created.body));const centre=created.body.data.centre._id;
    const admission=request.agent(app);await admission.post('/api/v1/auth/login').set('Origin',adminOrigin).send({email:'admission@example.test',password});assert.equal((await admission.get('/api/v1/admin/talent/offline/students')).status,403);
    assert.equal((await pub('get','/admit-card')).status,404);
    const sample=await admin.get('/api/v1/admin/talent/offline/admit-template').buffer(true).parse(binaryResponse);assert.equal(sample.status,200);assert.equal(sample.body.subarray(0,4).toString(),'%PDF');
    assert.equal((await adminWrite('post','offline/generate-admit-cards',{centre,publish:true})).status,409);
    const generated=await adminWrite('post','offline/generate-admit-cards',{centre,publish:false,className:'6'});assert.equal(generated.status,200,JSON.stringify(generated.body));assert.equal(generated.body.data.created,1);
    assert.equal((await AdmitCard.findOne()).rollNumber,id);assert.equal((await pub('get','/admit-card')).status,404);
    const repeated=await adminWrite('post','offline/generate-admit-cards',{centre,publish:false,className:'6'});assert.equal(repeated.body.data.created,0);assert.equal(repeated.body.data.preserved,1);
    const bulk=await admin.get('/api/v1/admin/talent/offline/admit-cards?className=6').buffer(true).parse(binaryResponse);assert.equal(bulk.status,200);assert.equal(bulk.body.subarray(0,4).toString(),'%PDF');
    await AdmitCard.deleteMany({});
    let assignment={centre,rollNumber:'TEST-0001',published:true,version:0};
    assert.equal((await adminWrite('put','offline/students/'+id+'/assignment',assignment)).status,409);
    assignment.published=false;let saved=await adminWrite('put','offline/students/'+id+'/assignment',assignment);assert.equal(saved.status,200,JSON.stringify(saved.body));
    assert.equal((await pub('get','/admit-card')).status,404);
    assert.equal((await adminWrite('put','offline/students/'+id+'/assignment',assignment)).status,409);
    await TalentSettings.updateOne({key:'talent-search'},{$set:{registrationOpen:false,examDate:new Date(Date.now()-60000),reportingTime:new Date(Date.now()-3600000)}});
    assignment={...assignment,published:true,version:1};saved=await adminWrite('put','offline/students/'+id+'/assignment',assignment);assert.equal(saved.status,200,JSON.stringify(saved.body));
    const card=await pub('get','/admit-card').buffer(true).parse(binaryResponse);assert.equal(card.status,200,JSON.stringify(card.body));const signedInCard=await publicClient.get('/api/v1/public/talent/registrations/'+id+'/admit-card').set('X-Registration-Token',studentSession);assert.equal(signedInCard.status,200);assert.equal(card.body.subarray(0,4).toString(),'%PDF');assert.match(card.headers['cache-control'],/no-store/);
    const output=new URL('../../../.test-artifacts/talent/',import.meta.url);await writeFile(new URL('admit-card.pdf',output),card.body);
    assert.equal((await publicClient.get('/api/v1/public/talent/registrations/'+id+'/admit-card').set('X-Registration-Token','z'.repeat(43))).status,404);
    const list=await admin.get('/api/v1/admin/talent/offline/students?className=6&centre='+centre);assert.equal(list.status,200);assert.equal(list.body.data.items.length,1);assert.equal(list.body.data.items[0].rollNumber,'TEST-0001');
    for(const kind of ['attendance','centres']){const report=await admin.get('/api/v1/admin/talent/offline/print?className=6&centre='+centre+'&kind='+kind).buffer(true).parse(binaryResponse);assert.equal(report.status,200);await writeFile(new URL(kind+'.pdf',output),report.body);}
    const attendance=await adminWrite('put','offline/students/'+id+'/attendance',{status:'PRESENT',version:0});assert.equal(attendance.status,200,JSON.stringify(attendance.body));
    assert.equal((await adminWrite('put','offline/students/'+id+'/attendance',{status:'ABSENT',version:0})).status,409);
    assert.equal((await adminWrite('put','offline/students/'+id+'/attendance',{result:{marks:101,maximumMarks:100,remarks:''},version:1})).status,400);
    assert.equal((await adminWrite('put','offline/students/'+id+'/attendance',{result:{marks:80,maximumMarks:100,remarks:'Test-only result'},version:1})).status,200);
    assert.equal((await ExamAttendance.findOne()).result.marks,80);assert.ok(await AuditLog.exists({action:'exam-assignment-update',recordId:id}));
    await TalentSettings.updateOne({key:'talent-search'},{$set:{examDate:original.examDate,reportingTime:original.reportingTime||null,registrationOpen:original.registrationOpen}});
    assert.equal((await adminWrite('put','offline/students/'+id+'/attendance',{status:'ABSENT',version:2})).status,409);
    assert.equal(await AdmitCard.countDocuments(),1);
    const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
    const filtered=await admin.get('/api/v1/admin/talent/registrations?q='+profile.mobile+'&registrationStatus=REGISTRATION_CONFIRMED&paymentFrom='+today+'&paymentTo='+today);assert.equal(filtered.body.data.total,1);
    const dashboard=(await admin.get('/api/v1/admin/talent/dashboard')).body.data.totals;assert.equal(dashboard.todayRegistrations,1);assert.equal(dashboard.monthRegistrations,1);
  });
  await t.test('wrong amount/currency cannot be confirmed and refunds update status, receipt availability and revenue',async()=>{
    const invalid=payment('captured',{amount:1});assert.equal((await webhook('payment.captured',invalid)).status,400);assert.equal((await pub('get')).body.data.registration.paymentStatus,'PAYMENT_SUCCESS');
    payments.set(captured.id,{...captured,status:'refunded',amount_refunded:10000});assert.equal((await webhook('refund.processed',captured)).status,200);const row=(await pub('get')).body.data.registration;assert.equal(row.paymentStatus,'PAYMENT_REFUNDED');assert.equal(row.registrationStatus,'FORM_SUBMITTED');assert.equal((await pub('get','/admit-card')).status,409);assert.equal((await pub('get','/receipt')).status,402);assert.equal((await admin.get('/api/v1/admin/talent/dashboard')).body.data.totals.totalRevenuePaise,0);
  });
  await t.test('ambiguous order creation recovers by receipt instead of creating another order',async()=>{
    const oldToken=token,oldId=id,oldKey=idempotency;token=randomBytes(32).toString('base64url');idempotency=randomUUID();await TalentSettings.updateOne({key:'talent-search'},{$set:{requireAdditionalDocument:true}});const response=await submit({...profile,name:'Another integration student',parentMobile:'9123456789'},token,idempotency,null);assert.equal(response.status,201,JSON.stringify(response.body));assert.deepEqual(response.body.data.registration.documents,[]);id=response.body.data.registration.registrationId;simulateOrderTimeout=true;
    assert.equal((await pub('post','/order')).status,500);const before=createCalls;assert.equal((await pub('post','/order')).status,200);assert.equal(createCalls,before);token=oldToken;id=oldId;idempotency=oldKey;
  });
  await t.test('new fees preserve existing orders and support INR 1 capture and refund',async()=>{
    const before=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
    assert.equal((await adminWrite('patch','settings/fee',{feePaise:100,version:before.version})).status,200);
    const created=await submit({...profile,name:'One Rupee Student',className:'11',subject:'Biology'},randomBytes(32).toString('base64url'),randomUUID(),null);
    assert.equal(created.status,201,JSON.stringify(created.body));assert.equal(created.body.data.registration.amountPaise,100);assert.equal(created.body.data.registration.profile.className,'11');
    assert.equal(created.body.data.registration.profile.subject,'Biology');
    const fresh=await TalentRegistration.findOne({registrationId:created.body.data.registration.registrationId});
    const {ensureTalentOrder,syncTalentPayment}=await import('../../services/talentPayments.js');
    const order=await ensureTalentOrder(fresh._id,gateway);assert.equal(order.amount,100);
    const current=(await admin.get('/api/v1/admin/talent/settings')).body.data.settings;
    assert.equal((await adminWrite('patch','settings/fee',{feePaise:10000,version:current.version})).status,200);
    assert.equal((await ensureTalentOrder(fresh._id,gateway)).amount,100);
    const item=payment('captured',{order_id:order.id,amount:100});
    await syncTalentPayment(item.id,gateway,'reconcile',fresh._id);
    assert.equal((await TalentRegistration.findById(fresh._id)).paymentStatus,'PAYMENT_SUCCESS');
    const filtered=await admin.get('/api/v1/admin/talent/registrations?className=11&subject=Biology');assert.equal(filtered.status,200);assert.equal(filtered.body.data.total,1);assert.equal(filtered.body.data.items[0].profile.subject,'Biology');
    const papers=await admin.get('/api/v1/admin/talent/offline/students?className=11&subject=Biology');assert.equal(papers.status,200);assert.equal(papers.body.data.items.length,1);assert.equal(papers.body.data.items[0].registration.profile.subject,'Biology');
    assert.equal((await admin.get('/api/v1/admin/talent/offline/students?subject=Commerce')).status,200);
    assert.equal((await admin.get('/api/v1/admin/talent/offline/students?subject=Arts')).status,400);
    payments.set(item.id,{...item,status:'refunded',amount_refunded:100});
    await syncTalentPayment(item.id,gateway,'reconcile',fresh._id);
    assert.equal((await TalentRegistration.findById(fresh._id)).paymentStatus,'PAYMENT_REFUNDED');
    assert.equal((await TalentPayment.findOne({gatewayPaymentId:item.id})).amountPaise,100);
  });

});
