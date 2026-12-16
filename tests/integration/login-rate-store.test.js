import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import mongoose from 'mongoose';
import {LoginRateStore} from '../../services/loginRateStore.js';
test('Mongo login limits persist across instances and concurrent requests, expire and fail closed',async()=>{
 const name='security_rate_test_'+randomBytes(16).toString('hex');let created=false;
 try{
  await mongoose.connect(process.env.TEST_MONGODB_URI,{serverSelectionTimeoutMS:10000});
  const db=mongoose.connection.db;assert.equal(await db.listCollections({name}).hasNext(),false);
  const collection=()=>db.collection(name);created=true;let clock=Date.now();
  const one=new LoginRateStore({collection,now:()=>clock}),two=new LoginRateStore({collection,now:()=>clock});one.init({windowMs:60000});two.init({windowMs:60000});
  const values=await Promise.all(Array.from({length:12},(_,i)=>(i%2?one:two).increment('synthetic-client')));
  assert.deepEqual(values.map(v=>v.totalHits).sort((a,b)=>a-b),Array.from({length:12},(_,i)=>i+1));
  const restarted=new LoginRateStore({collection,now:()=>clock});restarted.init({windowMs:60000});assert.equal((await restarted.increment('synthetic-client')).totalHits,13);
  await restarted.decrement('synthetic-client');assert.equal((await collection().findOne()).count,12);
  const row=await collection().findOne();assert.equal(Object.keys(row).sort().join(','),'_id,count,expiresAt');assert.match(row._id,/^[a-f0-9]{64}$/);
  clock+=60001;assert.equal((await restarted.increment('synthetic-client')).totalHits,1);
  const broken=new LoginRateStore({collection:()=>({findOneAndUpdate:async()=>{throw Error('offline');}})});broken.init({windowMs:60000});await assert.rejects(broken.increment('client'),error=>error.status===503);
 }finally{
  if(created&&mongoose.connection.readyState===1&&/^security_rate_test_[a-f0-9]{32}$/.test(name))await mongoose.connection.db.collection(name).drop().catch(e=>{if(e.code!==26)throw e;});
  await mongoose.disconnect();
 }
});
