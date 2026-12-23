import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createGzip,createGunzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import mongoose from 'mongoose';
const {BSON}=mongoose.mongo;
export async function backupDatabase(connection,folder){
 await mkdir(folder,{recursive:true});
 const db=connection.db,collections=await db.listCollections({type:'collection'}).toArray();
 const manifest={version:1,database:db.databaseName,createdAt:new Date().toISOString(),collections:[]};
 for(let i=0;i<collections.length;i++){
  const c=collections[i],collection=db.collection(c.name);
  manifest.collections.push({name:c.name,file:i+'.bson.gz',indexes:await collection.indexes(),options:c.options||{}});
 }
 const session=await connection.startSession();
 try{await session.withTransaction(async()=>{
  for(const entry of manifest.collections){
   const hash=createHash('sha256');let count=0;
   async function* documents(){for await(const doc of db.collection(entry.name).find({},{session})){const bytes=BSON.serialize(doc);hash.update(bytes);count++;yield bytes;}}
   await pipeline(documents(),createGzip(),createWriteStream(join(folder,entry.file),{mode:0o600}));
   entry.count=count;entry.sha256=hash.digest('hex');
  }
 },{readConcern:{level:'snapshot'}});}finally{await session.endSession();}
 await writeFile(join(folder,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});
 await verifyBackup(folder);return manifest;
}
export async function* backupDocuments(folder,entry){
 const stream=createReadStream(join(folder,entry.file)).pipe(createGunzip());let pending=Buffer.alloc(0);
 for await(const chunk of stream){pending=Buffer.concat([pending,chunk]);while(pending.length>=4){const length=pending.readInt32LE(0);if(length<5||length>16777216)throw new Error('Invalid BSON backup');if(pending.length<length)break;yield {document:BSON.deserialize(pending.subarray(0,length)),bytes:pending.subarray(0,length)};pending=pending.subarray(length);}}
 if(pending.length)throw new Error('Incomplete BSON backup');
}
export async function verifyBackup(folder){const manifest=JSON.parse(await readFile(join(folder,'manifest.json'),'utf8'));for(const entry of manifest.collections){const hash=createHash('sha256');let count=0;for await(const {bytes} of backupDocuments(folder,entry)){hash.update(bytes);count++;}if(count!==entry.count||hash.digest('hex')!==entry.sha256)throw new Error('Backup verification failed: '+entry.name);}return manifest;}
export async function restoreTestBackup(connection,folder){
 if(!/^bkg_talent_test_[a-f0-9]+$/.test(connection.name))throw new Error('Restore is restricted to isolated test databases');
 const manifest=await verifyBackup(folder);
 for(const entry of manifest.collections){const collection=connection.db.collection(entry.name);if(await collection.countDocuments())throw new Error('Restore target must be empty');let batch=[];for await(const {document} of backupDocuments(folder,entry)){batch.push(document);if(batch.length===500){await collection.insertMany(batch);batch=[];}}if(batch.length)await collection.insertMany(batch);const indexes=entry.indexes.filter(i=>i.name!=='_id_').map(({v,ns,...index})=>index);if(indexes.length)await collection.createIndexes(indexes);}
 return manifest;
}
