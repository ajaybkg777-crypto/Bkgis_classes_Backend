import {reserveRegistrationNumber} from './talentRegistrationNumbers.js';
import mongoose from 'mongoose';
import { registrationFee } from '../config/talentFee.js';
import { randomUUID,createHash } from 'node:crypto';
import { TalentRegistration,TalentPayment,TalentWebhookEvent,TalentDelivery } from '../models/TalentExam.js';
import { AuditLog } from '../models/Content.js';
import { fail } from '../middleware/auth.js';
import { serverFilter } from '../utils/serverFilter.js';
import { signatureMatches } from './talentGateway.js';
const validPayment=id=>typeof id==='string'&&/^pay_[A-Za-z0-9]{4,80}$/.test(id);
export function checkOrder(order,reg){if(!order||!/^order_[A-Za-z0-9]{4,80}$/.test(order.id)||order.amount!==registrationFee(reg)||order.currency!=='INR'||order.receipt!==(reg.checkoutReference||reg.registrationId))throw fail(502,'ORDER_MISMATCH','Payment order could not be verified');}
export async function ensureTalentOrder(registrationId,gateway){
  let reg=await TalentRegistration.findById(registrationId);
  if(reg.paymentStatus==='PAYMENT_SUCCESS')throw fail(409,'ALREADY_PAID','Registration is already paid');
  if(reg.paymentStatus==='PAYMENT_REFUNDED')throw fail(409,'PAYMENT_REFUNDED','Contact the BKG CLASSES office about your refunded registration');
  if(reg.orderId){const order=await gateway.fetchOrder(reg.orderId);checkOrder(order,reg);if(order.status==='paid'){await reconcileTalentRegistration(reg,gateway);throw fail(409,'ORDER_ALREADY_PAID','The gateway reports this order as paid. Check payment status before trying again');}return order;}
  if(reg.orderState==='uncertain'||(reg.orderState==='creating'&&reg.orderLeaseUntil<=new Date())){
    const found=await gateway.findOrder(reg.registrationId);
    if(found.length!==1)throw fail(503,'ORDER_RECONCILIATION_REQUIRED','Your order is being checked. Keep your Registration ID and contact the office before trying again');
    checkOrder(found[0],reg);await TalentRegistration.updateOne({_id:reg._id},{$set:{orderId:found[0].id,orderState:'ready'}});return found[0];
  }
  reg=await TalentRegistration.findOneAndUpdate({_id:registrationId,orderState:'none'},{$set:{orderState:'creating',orderLeaseUntil:new Date(Date.now()+60000)}},{returnDocument:'after'});
  if(!reg)throw fail(409,'ORDER_IN_PROGRESS','Your checkout is being prepared. Please wait and retry');
  try{
    const order=await gateway.createOrder({amount:registrationFee(reg),currency:'INR',receipt:reg.registrationId,notes:{registration_id:reg.registrationId,purpose:'BKG Talent Search Examination'}});
    checkOrder(order,reg);await TalentRegistration.updateOne({_id:reg._id},{$set:{orderId:order.id,orderState:'ready'}});return order;
  }catch(error){await TalentRegistration.updateOne({_id:reg._id,orderState:'creating'},{$set:{orderState:error.definitiveGatewayRejection?'none':'uncertain'}});throw error;}
}
export function validatePaymentAmount(payment,reg){
  if(payment.amount!==registrationFee(reg)||!Number.isSafeInteger(payment.amount_refunded||0)||(payment.amount_refunded||0)<0||(payment.amount_refunded||0)>registrationFee(reg))throw fail(400,'PAYMENT_MISMATCH','Payment amount does not match the saved registration fee');
}
export async function syncTalentPayment(paymentId,gateway,source='reconcile',expectedRegistrationId){
  if(!validPayment(paymentId))throw fail(400,'INVALID_PAYMENT_ID','Invalid payment identifier');
  const payment=await gateway.fetchPayment(paymentId);
  if(!payment||payment.id!==paymentId||payment.currency!=='INR'||!['created','authorized','captured','failed','refunded'].includes(payment.status)||!Number.isInteger(payment.amount_refunded||0)||(payment.amount_refunded||0)<0||(payment.amount_refunded||0)>payment.amount||(payment.status==='captured'&&payment.captured!==true))throw fail(400,'PAYMENT_MISMATCH','Payment amount, currency or status could not be verified');
  const reg=await TalentRegistration.findOne({orderId:payment.order_id});
  if(!reg||expectedRegistrationId&&String(reg._id)!==String(expectedRegistrationId))throw fail(400,'PAYMENT_MISMATCH','This payment does not belong to the registration');
  validatePaymentAmount(payment,reg);
  const order=await gateway.fetchOrder(reg.orderId);checkOrder(order,reg);
  const session=await mongoose.startSession();let confirmed=false;
  try{await session.withTransaction(async()=>{
    const current=await TalentRegistration.findById(reg._id).select('+credentialCiphertext').session(session);
    let row=await TalentPayment.findOne({kind:'talent',gatewayPaymentId:payment.id}).session(session);
    const refunded=Math.max(row?.refundAmountPaise||0,payment.amount_refunded||0);
    let status=payment.status;
    if(row?.status==='captured'&&['created','authorized','failed'].includes(status))status='captured';
    if(refunded>0||row?.status==='refunded')status='refunded';
    const data={kind:'talent',registrationId:reg._id,studentId:reg.studentId,gatewayPaymentId:payment.id,orderId:reg.orderId,amountPaise:registrationFee(reg),currency:'INR',status,method:String(payment.method||'unknown').slice(0,60),refundAmountPaise:refunded,gatewayCreatedAt:new Date((payment.created_at||Math.floor(Date.now()/1000))*1000),verifiedAt:row?.verifiedAt||new Date(),lastVerifiedAt:new Date(),source};
    if(['captured','refunded'].includes(status))data.paidAt=row?.paidAt||new Date();
    if(row){row.set(data);await row.save({session});}else{[row]=await TalentPayment.create([data],{session});}
    const attempts=await TalentPayment.find({kind:'talent',registrationId:reg._id}).session(session).sort({gatewayCreatedAt:-1,_id:-1});
    const settled=attempts.filter(p=>['captured','refunded'].includes(p.status));
    const fullyPaid=settled.filter(p=>p.refundAmountPaise===0&&p.status==='captured');
    const chosen=fullyPaid[0]||settled[0]||attempts[0];
    const wasConfirmed=current.registrationStatus==='REGISTRATION_CONFIRMED';
    current.currentPaymentId=chosen._id;current.refundAmountPaise=settled.reduce((sum,p)=>sum+p.refundAmountPaise,0);
    current.paymentStatus=fullyPaid.length?'PAYMENT_SUCCESS':settled.length?'PAYMENT_REFUNDED':chosen.status==='failed'?'PAYMENT_FAILED':'PAYMENT_PENDING';
    current.registrationStatus=fullyPaid.length?'REGISTRATION_CONFIRMED':'FORM_SUBMITTED';current.requiresReview=settled.length>1||settled.some(p=>p.refundAmountPaise>0&&p.refundAmountPaise<p.amountPaise);
    if(fullyPaid.length&&current.numberAfterPayment&&!current.registrationSequence){
      const number=await reserveRegistrationNumber(session);current.checkoutReference||=current.registrationId;current.registrationId=number.registrationId;current.registrationSequence=number.registrationSequence;
    }
    if(fullyPaid.length&&!current.confirmedAt)current.confirmedAt=new Date();
    if(!wasConfirmed&&current.registrationStatus==='REGISTRATION_CONFIRMED'&&current.credentialCiphertext){
      current.checkoutCredentialCiphertext=current.credentialCiphertext;
      current.checkoutCredentialsExpiresAt=new Date(Date.now()+30*60000);
    }
    current.revision+=1;await current.save({session});
    if(!wasConfirmed&&current.registrationStatus==='REGISTRATION_CONFIRMED'){
      confirmed=true;
      if(current.credentialsAfterPayment){
        await TalentDelivery.updateOne({key:current.id+':credentials:email'},{$set:{status:'pending'},$unset:{lastErrorCode:1},$setOnInsert:{registrationId:current._id,purpose:'credentials',channel:'email'}},{upsert:true,session});
      }else for(const channel of ['email','sms'])await TalentDelivery.updateOne({key:current.id+':confirmation:'+channel},{$setOnInsert:{registrationId:current._id,channel,status:'pending'}},{upsert:true,session});
      await AuditLog.create([{action:'talent-payment-confirmed',resource:'talent-exam',recordId:current.registrationId,details:{gatewayPaymentId:payment.id,source}}],{session});
    }
    if(wasConfirmed&&current.registrationStatus!=='REGISTRATION_CONFIRMED')await AuditLog.create([{action:'talent-payment-refunded',resource:'talent-exam',recordId:current.registrationId,details:{gatewayPaymentId:payment.id,refundAmountPaise:refunded}}],{session});
  });}finally{await session.endSession();}
  return {registrationId:reg.registrationId,confirmed};
}
export async function reconcileTalentRegistration(reg,gateway){
  if(!reg.orderId&&reg.orderState!=='none')await ensureTalentOrder(reg._id,gateway);
  reg=await TalentRegistration.findById(reg._id);if(!reg.orderId)return;
  const data=await gateway.orderPayments(reg.orderId);
  if(!Array.isArray(data.items)||data.items.length>100)throw fail(502,'INVALID_GATEWAY_RESPONSE','Unable to reconcile the order');
  for(const payment of data.items)await syncTalentPayment(payment.id,gateway,'reconcile',reg._id);
}
export async function handleTalentWebhook(raw,signature,eventId,config,gateway){
  if(!signatureMatches(raw,signature,config.webhookSecret)&&!signatureMatches(raw,signature,config.previousWebhookSecret))throw fail(400,'INVALID_WEBHOOK_SIGNATURE','Invalid webhook signature');
  let event;try{event=JSON.parse(raw.toString('utf8'));}catch{throw fail(400,'INVALID_WEBHOOK','Invalid webhook body');}
  if(typeof event.event!=='string')throw fail(400,'INVALID_WEBHOOK','Invalid webhook event');
  const digest=createHash('sha256').update(raw).digest('hex'),id=typeof eventId==='string'&&eventId.length<=200?eventId:digest;
  try{await TalentWebhookEvent.updateOne({eventId:id},{$setOnInsert:{eventType:event.event,digest,status:'new'}},{upsert:true});}catch(error){if(error.code!==11000)throw error;}
  const existing=await TalentWebhookEvent.findOne({eventId:id});
  if(existing.digest!==digest)throw fail(400,'WEBHOOK_EVENT_CONFLICT','Event identifier mismatch');
  if(existing.status==='processed')return {duplicate:true};
  const owner=randomUUID();const row=await TalentWebhookEvent.findOneAndUpdate(serverFilter({eventId:id,$or:[{status:{$in:['new','failed']}},{status:'processing',leaseUntil:{$lt:new Date()}}]}),{$set:{status:'processing',leaseOwner:owner,leaseUntil:new Date(Date.now()+60000)},$inc:{attempts:1}},{returnDocument:'after'});
  if(!row)throw fail(503,'WEBHOOK_BUSY','Webhook is being processed; retry later');
  try{
    const paymentId=event.payload?.payment?.entity?.id||event.payload?.refund?.entity?.payment_id;
    if(['payment.captured','payment.failed','payment.authorized','refund.processed','refund.created','refund.failed'].includes(event.event)){
      if(!validPayment(paymentId))throw fail(400,'INVALID_WEBHOOK','Missing payment identifier');
      // Ignore unrelated merchant payments; never attach them to a student.
      const rawOrder=event.payload?.payment?.entity?.order_id;
      const known=rawOrder?await TalentRegistration.exists({orderId:rawOrder}):await TalentPayment.exists({kind:'talent',gatewayPaymentId:paymentId});
      if(known)await syncTalentPayment(paymentId,gateway,'webhook');
    }
    await TalentWebhookEvent.updateOne({_id:row._id,leaseOwner:owner},{$set:{status:'processed',processedAt:new Date()},$unset:{leaseOwner:1,leaseUntil:1,lastErrorCode:1}});
    return {duplicate:false};
  }catch(error){await TalentWebhookEvent.updateOne({_id:row._id,leaseOwner:owner},{$set:{status:'failed',lastErrorCode:typeof error.code==='string'?error.code:'PROCESSING_FAILED'}});throw error;}
}
