import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { TalentRegistration,TalentSettings } from '../models/TalentExam.js';
import { requireOrigin,fail } from '../middleware/auth.js';
import { readPaymentRetry,paymentRetryRecord } from '../services/talentPaymentRetry.js';
import { ensureTalentOrder,syncTalentPayment,reconcileTalentRegistration } from '../services/talentPayments.js';
import { gatewayReady,signatureMatches } from '../services/talentGateway.js';

const limit=count=>rateLimit({windowMs:900000,limit:count,standardHeaders:'draft-8',legacyHeaders:false,handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED',message:'Too many payment requests. Please wait before trying again.'}})});
const noBody=req=>{if(req.body&&Object.keys(req.body).length)throw fail(400,'INVALID_REQUEST','The registration fee and payment order are set by the server.');};
export function talentPaymentRetryRoutes(config,gateway){
  const router=Router(),settingsConfig=config.talent||{};
  router.use(requireOrigin(config.origins),async(req,_res,next)=>{
    const claims=readPaymentRetry(req.get('X-Registration-Token'),config);
    if(!claims)throw fail(401,'CHECKOUT_SESSION_EXPIRED','This payment session has expired. Return to your form and continue to secure payment again.');
    const reg=await TalentRegistration.findById(claims.sub);
    if(!reg||(reg.credentialVersion||1)!==claims.version)throw fail(401,'CHECKOUT_SESSION_EXPIRED','This payment session has expired. Open your saved registration or continue from your form.');
    req.checkoutRegistration=reg;next();
  });
  async function status(req,res){
    const reg=await TalentRegistration.findById(req.checkoutRegistration._id),settings=await TalentSettings.findOne({key:'talent-search'}).lean();
    if(!reg)throw fail(404,'REGISTRATION_NOT_FOUND','This saved application could not be found. Contact BKG CLASSES.');
    res.json({data:{registration:paymentRetryRecord(reg),paymentOnHold:settings?.paymentHold!==false}});
  }
  router.get('/',status);
  router.post('/order',limit(12),async(req,res)=>{
    noBody(req);const settings=await TalentSettings.findOne({key:'talent-search'}).lean();
    if(settings?.paymentHold!==false||!gatewayReady(settingsConfig)||!/^[a-f0-9]{64}$/i.test(settingsConfig.fileKey||''))throw fail(409,'PAYMENT_ON_HOLD','Online payments are currently unavailable. Your application is saved.');
    const order=await ensureTalentOrder(req.checkoutRegistration._id,gateway);
    res.json({data:{order:{id:order.id,order_id:order.id,amount:order.amount,currency:order.currency},keyId:settingsConfig.keyId,schoolName:settings.schoolName}});
  });
  router.post('/verify',limit(30),async(req,res)=>{
    const fields=['razorpay_order_id','razorpay_payment_id','razorpay_signature'],body=req.body||{},reg=req.checkoutRegistration;
    if(Object.keys(body).some(key=>!fields.includes(key))||fields.some(key=>typeof body[key]!=='string'||!body[key]))throw fail(400,'MISSING_PAYMENT_FIELDS','Payment ID, order ID and signature are required.');
    if(!reg.orderId||body.razorpay_order_id!==reg.orderId||!signatureMatches(reg.orderId+'|'+body.razorpay_payment_id,body.razorpay_signature,settingsConfig.keySecret))throw fail(400,'INVALID_PAYMENT_SIGNATURE','Payment could not be verified.');
    await syncTalentPayment(body.razorpay_payment_id,gateway,'checkout',reg._id);await status(req,res);
  });
  router.post('/reconcile',limit(12),async(req,res)=>{noBody(req);await reconcileTalentRegistration(req.checkoutRegistration,gateway);await status(req,res);});
  return router;
}
