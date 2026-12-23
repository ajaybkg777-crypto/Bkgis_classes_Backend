import 'dotenv/config';
import mongoose from 'mongoose';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {School,SchoolChange} from '../models/School.js';
import {AuditLog} from '../models/Content.js';
import {schoolFields,schoolKey,stateKey,districtKey} from '../services/schools.js';
import {backupDatabase} from '../services/schoolBackup.js';
import {verifiedSchools} from '../config/verifiedSchools.js';
import {fileURLToPath} from 'node:url';
export async function runSchoolMigration(connection,backupRoot){
 const folder=resolve(backupRoot,'before-schools-'+new Date().toISOString().replace(/[:.]/g,'-'));
 const backup=await backupDatabase(connection,folder);
 const db=connection.db,session=await connection.startSession();let report;
 await School.createIndexes();await SchoolChange.createIndexes();
 const digest=async(name,omit=[])=>{const hash=createHash('sha256');let count=0;for await(const row of db.collection(name).find({},{session}).sort({_id:1})){for(const k of omit)delete row[k];hash.update(mongoose.mongo.BSON.serialize(row));count++;}return {count,sha256:hash.digest('hex')};};
 try{await session.withTransaction(async()=>{
  const before={registrations:await digest('registrations',['schoolId','originalSchoolName']),payments:await digest('payments'),students:await digest('students')};
  const masters=new Map();for(const definition of verifiedSchools){const keys=[...new Set([definition.name,...definition.aliases].map(schoolKey))],identity=definition.branch+'|'+schoolKey(definition.name);
   let school=await School.findOne({identity}).session(session);
   if(!school){[school]=await School.create([{identity,name:definition.name,branch:definition.branch,branchLabel:definition.branchLabel,verificationSource:definition.source,keys,verified:true}],{session});await AuditLog.create([{action:'school-verified-master-created',resource:'schools',recordId:String(school._id),details:{source:definition.source}}],{session});}
   masters.set(definition,school);
  }
  let linked=0,verified=0;const pending=[];
  for await(const row of db.collection('registrations').find({schoolId:{$exists:false}},{session})){
   const definition=stateKey(row.profile.state)==='madhyapradesh'&&districtKey(row.profile.district)==='khargone'?verifiedSchools.find(d=>[d.name,...d.aliases].some(a=>schoolKey(a)===schoolKey(row.profile.schoolName))):null;
   const fields=definition?{schoolId:masters.get(definition)._id,originalSchoolName:row.profile.schoolName}:await schoolFields(row.profile,session);
   await db.collection('registrations').updateOne({_id:row._id,schoolId:{$exists:false}},{$set:fields},{session});linked++;if(definition)verified++;else pending.push({name:row.profile.schoolName,schoolId:String(fields.schoolId)});
  }
  const after={registrations:await digest('registrations',['schoolId','originalSchoolName']),payments:await digest('payments'),students:await digest('students')};
  if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Migration preservation check failed; transaction rolled back');
  await AuditLog.create([{action:'school-migration',resource:'schools',details:{linked,verified,backup:folder,totals:after}}],{session});
  report={backup:folder,backupCollections:backup.collections.length,linked,verified,pending,checks:after};
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
 await writeFile(resolve(folder,'migration-report.json'),JSON.stringify(report,null,2),{mode:0o600});return report;
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){
 if(!process.argv.includes('--apply'))throw new Error('Pass --apply to create a full verified backup and migrate existing school references');
 if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI is required');
 try{await mongoose.connect(process.env.MONGODB_URI,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:10000});const hello=await mongoose.connection.db.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('Migration requires a replica set');const report=await runSchoolMigration(mongoose.connection,resolve(process.env.SCHOOL_BACKUP_DIR||'backups'));console.log(JSON.stringify(report,null,2));}catch(error){console.error(JSON.stringify({error:error.name,code:error.code,message:error.safeMessage?error.message:'School migration failed; no credentials logged. Inspect database readiness and backup permissions.'}));process.exitCode=1;}finally{await mongoose.disconnect();}
}
