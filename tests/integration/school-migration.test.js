import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {randomBytes} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runSchoolMigration} from '../../utils/migrateSchools.js';
import {restoreTestBackup} from '../../services/schoolBackup.js';
import {dropTalentTestDatabase} from '../../utils/dropTalentTestDatabase.js';
test('backup restores and verified migration preserves all student and payment bytes',{timeout:60000},async t=>{
 const uri=process.env.TEST_MONGODB_URI||'mongodb://127.0.0.1:27019/?replicaSet=schoolTest',dbName='bkg_talent_test_'+randomBytes(8).toString('hex');
 await mongoose.connect(uri,{dbName,serverSelectionTimeoutMS:5000});
 t.after(async()=>{await dropTalentTestDatabase(mongoose.connection,dbName);await mongoose.disconnect();});
 const db=mongoose.connection.db;
 const profile={state:'MP',district:'Khargone',city:'Gogawa',name:'Fixture student',schoolName:'BKGIS Khargone'};
 const rows=[{_id:new mongoose.Types.ObjectId(),registrationId:'BKG-000001',idempotencyKey:'one',fingerprint:'one',examKey:'talent-search',profile,amountPaise:10000,paymentStatus:'PAYMENT_SUCCESS',privateField:{nested:'preserve'}},{_id:new mongoose.Types.ObjectId(),registrationId:'BKG-000002',idempotencyKey:'two',fingerprint:'two',examKey:'talent-search',profile:{...profile,schoolName:'BKG INTERNATIONAL SCHOOL',city:'Khargone'}},{_id:new mongoose.Types.ObjectId(),registrationId:'BKG-000003',idempotencyKey:'three',fingerprint:'three',examKey:'talent-search',profile:{...profile,schoolName:'Kendriya vidyalaya',city:'Khargone'}},{_id:new mongoose.Types.ObjectId(),registrationId:'BKG-000004',idempotencyKey:'four',fingerprint:'four',examKey:'talent-search',profile:{...profile,schoolName:'Aaditya international school'}},{_id:new mongoose.Types.ObjectId(),registrationId:'BKG-000005',idempotencyKey:'five',fingerprint:'five',examKey:'talent-search',profile:{...profile,schoolName:'Aaditya Vidya Vihar Hr.Sec.school'}}];
 await db.collection('registrations').insertMany(rows);const payment={_id:new mongoose.Types.ObjectId(),amountPaise:10000,refundAmountPaise:2500,status:'captured',registrationId:rows[0]._id};await db.collection('payments').insertOne(payment);await db.collection('students').insertOne({_id:new mongoose.Types.ObjectId(),name:'Preserve fixture'});
 const root=await mkdtemp(join(tmpdir(),'school-migration-')),report=await runSchoolMigration(mongoose.connection,root);
 assert.equal(report.linked,5);assert.equal(report.verified,4);assert.equal(report.pending.length,1);
 const after=await db.collection('registrations').find().sort({_id:1}).toArray();
 assert.equal(String(after[0].schoolId),String(after[1].schoolId));assert.notEqual(String(after[3].schoolId),String(after[4].schoolId));
 for(let i=0;i<rows.length;i++){assert.equal(after[i].originalSchoolName,rows[i].profile.schoolName);const {schoolId,originalSchoolName,...rest}=after[i];assert.deepEqual(rest,rows[i]);}
 assert.deepEqual(await db.collection('payments').findOne({_id:payment._id}),payment);
 const restoreName='bkg_talent_test_'+randomBytes(8).toString('hex'),restored=await mongoose.createConnection(uri,{dbName:restoreName}).asPromise();
 try{await restoreTestBackup(restored,report.backup);assert.deepEqual(await restored.db.collection('registrations').find().sort({_id:1}).toArray(),rows);assert.deepEqual(await restored.db.collection('payments').findOne({_id:payment._id}),payment);}finally{await dropTalentTestDatabase(restored,restoreName);await restored.close();}
 const repeat=await runSchoolMigration(mongoose.connection,root);assert.equal(repeat.linked,0);
});
