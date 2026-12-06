import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { createApp } from '../../app.js';
import { initializeContent,defaults } from '../../routes/cmsRoutes.js';
import { AdminUser } from '../../models/AdminUser.js';
import { AuditLog } from '../../models/Content.js';
test('CMS publishing, real academic totals, enquiries, uploads and payment verification', {timeout:120000}, async t=>{
  const dbName='bkg_admin_test_'+randomUUID().replaceAll('-','').slice(0,20);
  mongoose.set('strictQuery',true);mongoose.set('sanitizeFilter',true);
  await mongoose.connect(process.env.TEST_MONGODB_URI||'mongodb://127.0.0.1:27017',{dbName,serverSelectionTimeoutMS:5000});
  t.after(async()=>{assert.equal(mongoose.connection.name,dbName);assert.match(dbName,/^bkg_admin_test_[a-f0-9]{20}$/);await mongoose.connection.dropDatabase();await mongoose.disconnect();});
  await initializeContent();
  const origin='http://127.0.0.1:5174',password='integration-private-password',config={origins:[origin],nodeEnv:'test',jwtSecret:randomBytes(48).toString('hex')};
  await AdminUser.create({name:'CMS operator',email:'cms@example.test',role:'super_admin',passwordHash:await bcrypt.hash(password,12)});
  const app=createApp(config),agent=request.agent(app);
  const session=await agent.post('/api/v1/auth/login').set('Origin',origin).send({email:'cms@example.test',password});assert.equal(session.status,200);
  const csrf=session.body.data.csrfToken;
  const mutate=(method,url,body)=>agent[method]('/api/v1/'+url).set('Origin',origin).set('X-CSRF-Token',csrf).send(body);
  await t.test('publishes every original page, rejects lost updates, blocks unsafe links',async()=>{
    for(const section of (await agent.get('/api/v1/admin/cms')).body.data.sections){
      const result=await mutate('put','admin/cms/'+section.key,{values:section.values,version:section.version});assert.equal(result.status,200,section.key+' '+JSON.stringify(result.body));
      assert.equal((await mutate('put','admin/cms/'+section.key,{values:section.values,version:section.version})).status,409);
    }
    const current=(await agent.get('/api/v1/admin/cms')).body.data.sections.find(s=>s.key==='Homepage');
    const textKey=Object.keys(current.fields).find(key=>current.fields[key].kind==='text');current.values[textKey]='Saved MongoDB headline';
    assert.equal((await mutate('put','admin/cms/Homepage',{values:current.values,version:current.version})).status,200);
    assert.equal((await request(app).get('/api/v1/public/site')).body.data.sections.Homepage[textKey],'Saved MongoDB headline');
    assert.equal((await agent.put('/api/v1/admin/cms/Homepage').set('Origin',origin).send({values:current.values,version:current.version})).status,403);
    const bad=structuredClone(defaults.Gallery.defaults);bad.images[0].image='javascript:alert(1)';
    assert.equal((await mutate('put','admin/cms/Gallery',{values:bad,version:2})).status,400);
  });
  let studentId,courseId,paymentId;
  await t.test('records drive dashboard totals and finalized payments are immutable',async()=>{
    const course=await mutate('post','admin/courses',{name:'Integration course',active:true,fees:500});assert.equal(course.status,201);courseId=course.body.data.course._id;
    const student=await mutate('post','admin/manage/students',{name:'Integration student',courseId,status:'active'});assert.equal(student.status,201);studentId=student.body.data.item._id;
    assert.equal((await mutate('post','admin/manage/admissions',{studentId,courseId,status:'approved'})).status,201);
    assert.equal((await mutate('post','admin/manage/teachers',{name:'Integration teacher',active:true})).status,201);
    assert.equal((await mutate('post','admin/manage/batches',{name:'Integration batch',courseId,capacity:20,status:'active'})).status,201);
    assert.equal((await mutate('post','admin/manage/payments',{studentId,amountPaise:12345,method:'cash',status:'approved'})).status,400);
    const payment=await mutate('post','admin/manage/payments',{studentId,amountPaise:12345,method:'cash',status:'pending'});assert.equal(payment.status,201);paymentId=payment.body.data.item._id;
    let totals=(await agent.get('/api/v1/admin/dashboard')).body.data.totals;assert.equal(totals.students,1);assert.equal(totals.admissions,1);assert.equal(totals.teachers,1);assert.equal(totals.batches,1);assert.equal(totals.feesCollected,0);assert.equal(totals.pendingPayments,1);
    assert.equal((await mutate('patch','admin/manage/payments/'+paymentId,{status:'approved',amountPaise:1})).status,400);
    assert.equal((await mutate('patch','admin/manage/payments/'+paymentId,{status:'approved'})).status,200);
    totals=(await agent.get('/api/v1/admin/dashboard')).body.data.totals;assert.equal(totals.feesCollected,123.45);assert.equal(totals.pendingPayments,0);
    assert.equal((await mutate('patch','admin/manage/payments/'+paymentId,{amountPaise:1})).status,409);
    assert.equal((await mutate('delete','admin/manage/payments/'+paymentId)).status,403);
    assert.equal((await mutate('delete','admin/manage/students/'+studentId)).status,409);
    assert.ok((await agent.get('/api/v1/admin/manage/students?q=Integration')).body.data.total===1);
    assert.equal((await mutate('post','admin/manage/admissions',{studentId:new mongoose.Types.ObjectId().toString(),courseId})).status,400);
  });
  await t.test('enquiries persist and private notices are not exposed',async()=>{
    const enquiry=await request(app).post('/api/v1/public/enquiries').send({name:'Parent',mobile:'9826763101',email:'parent@example.test',message:'Please contact me'});assert.equal(enquiry.status,201);assert.match(enquiry.body.data.id,/^[a-f0-9]{24}$/);
    const saved=(await agent.get('/api/v1/admin/manage/enquiries')).body.data;assert.equal(saved.total,1);assert.equal(saved.items[0].message,'Please contact me');assert.equal(saved.items[0].email,'parent@example.test');assert.equal(saved.items[0].status,'new');assert.ok(saved.items[0].createdAt);
    assert.equal((await request(app).get('/api/v1/admin/manage/enquiries')).status,401);
    assert.equal((await agent.get('/api/v1/admin/manage/enquiries?status=new')).body.data.total,1);
    assert.equal((await agent.get('/api/v1/admin/manage/enquiries?status=closed')).body.data.total,0);
    assert.equal((await agent.get('/api/v1/admin/manage/enquiries?status=invalid')).status,400);
    assert.equal((await mutate('patch','admin/manage/enquiries/'+enquiry.body.data.id,{status:'contacted'})).status,200);
    assert.equal((await agent.get('/api/v1/admin/manage/enquiries?status=contacted')).body.data.total,1);
    assert.equal((await mutate('patch','admin/manage/enquiries/'+enquiry.body.data.id,{status:'closed'})).status,200);
    assert.equal((await agent.get('/api/v1/admin/manage/enquiries?status=closed')).body.data.total,1);

    for(const audience of ['all','staff','students'])assert.equal((await mutate('post','admin/manage/notifications',{title:audience,message:'Notice',audience,published:true})).status,201);
    const notices=(await request(app).get('/api/v1/public/announcements')).body.data.items;assert.equal(notices.length,1);assert.equal(notices[0].title,'all');
  });
  await t.test('uploads reject active content, serve images, record changes in audit logs',async()=>{
    const upload=(buffer,name)=>agent.post('/api/v1/admin/cms/media/upload').set('Origin',origin).set('X-CSRF-Token',csrf).attach('image',buffer,name);
    assert.equal((await upload(Buffer.from('<svg/>'),'x.svg')).status,400);
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1cAAAAASUVORK5CYII=','base64');
    const result=await upload(png,'pixel.png');assert.equal(result.status,201);const url=result.body.data.url;assert.match(url,/^\/media\/[a-f0-9-]+\.png$/);
    t.after(()=>unlink(new URL('../../uploads/public/'+url.split('/').at(-1),import.meta.url)));
    assert.equal((await request(app).get(url)).status,200);
    assert.ok(await AuditLog.countDocuments({action:'verify-payment'}));
  });
});
