import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../app.js';
import { defaults, validateContent } from '../routes/cmsRoutes.js';
import { managementInput,canReadReference } from '../routes/managementRoutes.js';
test('CMS rejects unsafe URLs and unknown keys while allowing text and empty lists', () => {
  for (const value of ['javascript:alert(1)','data:text/html,test','//evil.example']) assert.throws(()=>validateContent(value,'','image'),{status:400});
  assert.equal(validateContent('/media/photo.jpg','','image'),'/media/photo.jpg');
  assert.equal(validateContent('tel:+919826763101','','url'),'tel:+919826763101');
  assert.throws(()=>validateContent({title:'x',injected:'x'},{title:''}),{status:400});
  assert.deepEqual(validateContent([],[{name:'',subjects:['']}]),[]);
  for (const section of Object.values(defaults)) for(const [key,value] of Object.entries(section.defaults)) {
    if(Array.isArray(value)) continue;
    assert.doesNotThrow(()=>validateContent(value,value,section.fields[key].kind==='url'?'url':section.fields[key].kind==='image'?'image':key));
  }
});
test('record inputs reject injected operators, invalid amounts and unsupported fields', async () => {
  for(const body of [{name:{$gt:''}},{$set:{name:'x'}},{status:'invented'},{name:' '.repeat(3)}]) await assert.rejects(managementInput('students',body),{status:400});
  for(const amountPaise of [0,-1,1.5,Infinity,'100']) await assert.rejects(managementInput('payments',{amountPaise}),{status:400});
  assert.deepEqual(await managementInput('students',{name:' New student ',status:'active'}),{name:'New student',status:'active'});
});
test('all website and management writes require an authenticated staff session', async () => {
  const app=createApp({origins:['http://127.0.0.1:5174'],databaseReady:()=>false});
  for(const url of ['/api/v1/admin/cms','/api/v1/admin/manage/schema','/api/v1/admin/manage/students','/api/v1/admin/manage/audit']) assert.equal((await request(app).get(url)).status,401);
  assert.equal((await request(app).put('/api/v1/admin/cms/Homepage').send({values:{}})).status,401);
  assert.equal((await request(app).get('/api/v1/public/site')).status,503);
});

test('reference options respect module permissions rather than exposing every resource',()=>{
 assert.equal(canReadReference('examination_manager','students'),true);assert.equal(canReadReference('examination_manager','exams'),true);
 for(const resource of ['payments','teachers','enquiries','notifications'])assert.equal(canReadReference('examination_manager',resource),false);
 assert.equal(canReadReference('admission_manager','courses'),true);assert.equal(canReadReference('admission_manager','attempts'),false);assert.equal(canReadReference('unknown','students'),false);assert.equal(canReadReference('super_admin','payments'),true);
});
