import mongoose from 'mongoose';
import { AdminUser } from '../models/AdminUser.js';
import { AuditLog } from '../models/Content.js';
// Copy-once by immutable _id; keep the original collections as rollback copies.
// Existing IDs and sessions remain valid. Never overwrite newer admin/audit records.
export async function migrateLegacyCollections(){
  const db=mongoose.connection.db;
  for(const[source,target]of [['adminusers','admin_users'],['auditlogs','audit_logs']]){
    if(!await db.listCollections({name:source}).hasNext())continue;
    let batch=[];for await(const document of db.collection(source).find({})){
      batch.push({updateOne:{filter:{_id:document._id},update:{$setOnInsert:document},upsert:true}});
      if(batch.length===500){await db.collection(target).bulkWrite(batch,{ordered:true});batch=[];}
    }
    if(batch.length)await db.collection(target).bulkWrite(batch,{ordered:true});
  }
  await AdminUser.createIndexes();await AuditLog.createIndexes();
}
