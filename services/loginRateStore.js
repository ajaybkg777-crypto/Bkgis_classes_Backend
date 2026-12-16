import {createHash} from 'node:crypto';
import mongoose from 'mongoose';
import {fail} from '../middleware/auth.js';
export const loginRateCollection=()=>mongoose.connection.db.collection('admin_login_limits');
export async function initializeLoginRateStore(){
 await loginRateCollection().createIndex({expiresAt:1},{expireAfterSeconds:0});
}
// Shared across processes and restarts. No raw IP, email, password or token is stored.
export class LoginRateStore{
 constructor({collection=loginRateCollection,now=Date.now}={}){this.collection=collection;this.now=now;this.localKeys=false;}
 init(options){this.windowMs=options.windowMs;}
 id(key){return createHash('sha256').update('admin-login:'+key).digest('hex');}
 async increment(key){
  const now=new Date(this.now()),reset=new Date(now.getTime()+this.windowMs),expired={$lte:[{$ifNull:['$expiresAt',new Date(0)]},now]};
  const update=[{$set:{count:{$cond:[expired,1,{$add:[{$ifNull:['$count',0]},1]}]},expiresAt:{$cond:[expired,reset,'$expiresAt']}}}];
  try{
   let row;
   try{row=await this.collection().findOneAndUpdate({_id:this.id(key)},update,{upsert:true,returnDocument:'after'});}
   catch(error){if(error.code!==11000)throw error;row=await this.collection().findOneAndUpdate({_id:this.id(key)},update,{upsert:true,returnDocument:'after'});}
   if(!row||!Number.isSafeInteger(row.count))throw Error('Invalid limiter state');
   return {totalHits:row.count,resetTime:row.expiresAt};
  }catch{throw fail(503,'AUTH_UNAVAILABLE','Sign-in protection is temporarily unavailable. Please try again shortly');}
 }
 async decrement(key){await this.collection().updateOne({_id:this.id(key)},[{$set:{count:{$max:[0,{$subtract:[{$ifNull:['$count',0]},1]}]}}}]);}
 async resetKey(key){await this.collection().deleteOne({_id:this.id(key)});}
}
