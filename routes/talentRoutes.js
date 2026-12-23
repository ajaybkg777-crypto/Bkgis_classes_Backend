import {schoolFields,schoolKey as masterSchoolKey} from '../services/schools.js';
import {School,SchoolChange} from '../models/School.js';
import {exportFields,selectedFields,customExcel,customPdf} from '../services/talentCustomExport.js';
import {initializeRegistrationNumbers} from '../services/talentRegistrationNumbers.js';
import { validRegistrationId,createRegistrationId } from '../services/talentIdentifiers.js';
import { settingsFee,registrationFee,DEFAULT_TALENT_FEE } from '../config/talentFee.js';
import express,{ Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { randomUUID,randomBytes } from 'node:crypto';
import { Student } from '../models/Institute.js';
import { AuditLog } from '../models/Content.js';
import { TalentSettings,TalentRegistration,TalentPayment,TalentWebhookEvent,TalentDelivery,TalentRegistrationCounter,PAYMENT_STATUSES,TALENT_CLASSES,TALENT_RECORD_CLASSES,TALENT_SUBJECTS } from '../models/TalentExam.js';
import { requireAuth,requireOrigin,requireCsrf,fail } from '../middleware/auth.js';
import { validateProfile,fingerprint,normalizeName,tokenHash,validToken,settingsInput } from '../services/talentValidation.js';
import { gatewayReady,razorpayGateway,signatureMatches } from '../services/talentGateway.js';
import { paymentActivationRequired,verifyPaymentConnection } from '../services/talentActivation.js';
import { ensureTalentOrder,syncTalentPayment,reconcileTalentRegistration,handleTalentWebhook } from '../services/talentPayments.js';
import { saveTalentFiles,removeTalentFiles,readTalentFile } from '../services/talentFiles.js';
import { talentWorkbook,talentWorkbookBuffer,talentReceipt } from '../services/talentReports.js';
import { enqueueTalentConfirmation } from '../services/talentNotifications.js';
import { serverFilter } from '../utils/serverFilter.js';
import { initializeOfflineExam } from '../models/OfflineExam.js';
import { offlineExamRoutes } from './offlineExamRoutes.js';
import { studentAdmitCard } from '../services/offlineExam.js';
import { queuePaymentRecovery,consumePaymentRecovery,recoveryNotice } from '../services/talentRecovery.js';
import { issuePaymentRetry } from '../services/talentPaymentRetry.js';
import { talentPaymentRetryRoutes } from './talentPaymentRetryRoutes.js';
import bcrypt from 'bcrypt';
import { emailReady,emailProvider,verifyTalentEmail } from '../services/talentEmail.js';
import { issueStudentCredentials,credentialResponse,verifyStudentPassword,createStudentSession,readStudentSession,createPasswordSetup } from '../services/talentCredentials.js';
const limit=(count,windowMs=900000)=>rateLimit({windowMs,limit:count,standardHeaders:'draft-8',legacyHeaders:false,handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED',message:'Too many requests. Please wait before trying again'}})});
const upload=multer({storage:multer.memoryStorage(),limits:{files:2,fileSize:5*1024*1024,fields:3,fieldSize:20000}}).fields([{name:'photograph',maxCount:1},{name:'document',maxCount:1}]);
export const talentReady=config=>gatewayReady(config)&&/^[a-f0-9]{64}$/i.test(config.fileKey||'');
export async function initializeTalent(){
  await initializeOfflineExam();
  for(const Model of [School,SchoolChange,TalentSettings,TalentRegistration,TalentPayment,TalentWebhookEvent,TalentDelivery,TalentRegistrationCounter])await Model.createIndexes();
  await initializeRegistrationNumbers();
  await TalentSettings.updateOne({key:'talent-search'},{$setOnInsert:{key:'talent-search'}},{upsert:true});
  await TalentSettings.updateOne(serverFilter({key:'talent-search',paymentHold:{$exists:false}}),{$set:{paymentHold:true}});
  await TalentSettings.updateOne({key:'talent-search'},{$set:{examinationMode:'OFFLINE'}});
  await TalentSettings.updateOne(serverFilter({key:'talent-search',feePaise:{$exists:false}}),{$set:{feePaise:DEFAULT_TALENT_FEE},$inc:{version:1}});
}
export function canRegister(settings,config,now=new Date()){
  return /^[a-f0-9]{64}$/i.test(config.fileKey||'')&&settings.registrationOpen&&(!settings.registrationOpensAt||settings.registrationOpensAt<=now)&&(!settings.registrationClosesAt||settings.registrationClosesAt>=now);
}
export const canPay=(settings,config)=>settings?.paymentHold===false&&talentReady(config);
export function publicTalentRecord(reg){
  const row=reg.toObject?reg.toObject():reg;
  return {schoolId:row.schoolId,originalSchoolName:row.originalSchoolName,registrationId:row.registrationId,numberAfterPayment:!!row.numberAfterPayment,registrationSequence:row.registrationSequence,profile:row.profile,registrationStatus:row.registrationStatus,paymentStatus:row.paymentStatus,amountPaise:registrationFee(row),currency:row.currency,createdAt:row.createdAt,confirmedAt:row.confirmedAt,refundAmountPaise:row.refundAmountPaise,revision:row.revision,requiresReview:row.requiresReview,passwordChanged:(row.credentialVersion||1)>1,
    payment:row.currentPaymentId&&typeof row.currentPaymentId==='object'&&row.currentPaymentId.gatewayPaymentId?{transactionId:row.currentPaymentId.gatewayPaymentId,method:row.currentPaymentId.method,status:row.currentPaymentId.status,verifiedAt:row.currentPaymentId.paidAt||row.currentPaymentId.verifiedAt}:null,
    documents:row.documents.map(({id,type,mime,name,size})=>({id,type,mime,name,size})),orderState:row.orderState};
}
async function serveReceipt(reg,res){
  if(reg.registrationStatus!=='REGISTRATION_CONFIRMED'||reg.paymentStatus!=='PAYMENT_SUCCESS')throw fail(402,'PAYMENT_REQUIRED','Receipt is available after verified successful payment');
  const settings=await TalentSettings.findOne({key:'talent-search'}).lean(),data=await talentReceipt(reg,settings);
  res.set({'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${reg.registrationId}-receipt.pdf"`,'Cache-Control':'private, no-store'}).send(data);
}
async function serveDocument(reg,id,res,config){const doc=reg.documents.find(d=>d.id===id);if(!doc)throw fail(404,'NOT_FOUND','Document not found');const data=await readTalentFile(doc,config);res.set({'Content-Type':doc.mime,'Content-Disposition':`attachment; filename="${doc.name}"`,'Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff'}).send(data);}
export function talentPublicRoutes(config,databaseReady){
  const router=Router(),settingsConfig=config.talent||{},gateway=config.talentGateway||razorpayGateway(settingsConfig);
  router.use(limit(180,60000),(_req,_res,next)=>databaseReady()?next():next(fail(503,'DATABASE_UNAVAILABLE','Registration service is unavailable')));
  router.use('/payment-retry',talentPaymentRetryRoutes(config,gateway));
  async function resumeDuplicate(profile,res){
    const reg=await TalentRegistration.findOne({examKey:'talent-search',fingerprint:fingerprint(profile)});
    if(!reg)return false;
    const checkout=issuePaymentRetry(reg,profile,config);
    if(checkout){res.json({data:{checkout}});return true;}
    await AuditLog.create({action:'talent-duplicate-attempt',resource:'talent-exam'});
    throw fail(409,'ALREADY_REGISTERED','An application with these details already exists. Use your saved link or email recovery to check its payment status.');
  }
  router.get('/settings',async(_req,res)=>{
    const settings=await TalentSettings.findOne({key:'talent-search'}).select('-updatedBy -__v').lean();
    if(!settings)throw fail(503,'EXAM_UNAVAILABLE','Examination information is unavailable');
    res.json({data:{settings:{...settings,_id:undefined,feePaise:settingsFee(settings),currency:'INR'},acceptingRegistrations:canRegister(settings,settingsConfig),paymentConfigured:gatewayReady(settingsConfig),checkoutFlow:'payment-first',subjectOptions:TALENT_SUBJECTS,subjectRequiredForClasses:['11','12'],registrationNumberFormat:'BKG-000001'}});
  });
  router.post('/registration-recovery',requireOrigin(config.origins),limit(5),async(req,res)=>{
    await queuePaymentRecovery(req.body,settingsConfig);res.status(202).json({data:{message:recoveryNotice}});
  });
  router.post('/registration-recovery/verify',requireOrigin(config.origins),limit(10),async(req,res)=>{
    res.json({data:await consumePaymentRecovery(req.body)});
  });
  router.post('/login',requireOrigin(config.origins),limit(10),async(req,res)=>{
    const {registrationId,password}=req.body||{};
    if(Object.keys(req.body||{}).some(k=>!['registrationId','password'].includes(k))||typeof registrationId!=='string'||!validRegistrationId(registrationId)||typeof password!=='string'||Buffer.byteLength(password,'utf8')>72||password.length<1)throw fail(401,'INVALID_STUDENT_LOGIN','Registration number or password is incorrect');
    const reg=await TalentRegistration.findOne({registrationId}).select('+passwordHash');
    if(!await verifyStudentPassword(reg,password)||(reg.credentialsAfterPayment&&!reg.confirmedAt))throw fail(401,'INVALID_STUDENT_LOGIN','Registration number or password is incorrect');
    res.json({data:{registrationId:reg.registrationId,accessToken:createStudentSession(reg,config),expiresIn:3600}});
  });
  router.post('/password-setup',requireOrigin(config.origins),limit(10),async(req,res)=>{
    const {registrationId,token,password}=req.body||{};
    if(Object.keys(req.body||{}).some(k=>!['registrationId','token','password'].includes(k))||typeof registrationId!=='string'||!validRegistrationId(registrationId)||!validToken(token)||typeof password!=='string'||password.length<10||Buffer.byteLength(password)>72)throw fail(400,'INVALID_PASSWORD_SETUP','Use a valid setup link and a password of 10 to 72 bytes');
    const filter={registrationId,passwordSetupHash:tokenHash(token),passwordSetupExpiresAt:{$gt:new Date()}};
    if(!await TalentRegistration.exists(serverFilter(filter)))throw fail(400,'INVALID_PASSWORD_SETUP','The password setup link is invalid, expired or already used. Contact BKG CLASSES for a new link');
    const passwordHash=await bcrypt.hash(password,12);
    const reg=await TalentRegistration.findOneAndUpdate(serverFilter(filter),{$set:{passwordHash,accessTokenHash:tokenHash(randomBytes(32).toString('base64url'))},$inc:{credentialVersion:1},$unset:{checkoutCredentialCiphertext:1,checkoutCredentialsExpiresAt:1,passwordSetupHash:1,passwordSetupCiphertext:1,passwordSetupExpiresAt:1,credentialCiphertext:1}},{returnDocument:'after'});
    if(!reg)throw fail(400,'INVALID_PASSWORD_SETUP','The password setup link is invalid, expired or already used');
    await AuditLog.create({action:'student-password-setup',resource:'talent-exam',recordId:reg.registrationId});
    res.json({data:{registrationId:reg.registrationId,accessToken:createStudentSession(reg,config),expiresIn:3600}});
  });
  router.post('/registrations',requireOrigin(config.origins),limit(10,3600000),upload,async(req,res)=>{
    const settings=await TalentSettings.findOne({key:'talent-search'});
    if(!settings||!canRegister(settings,settingsConfig))throw fail(409,'REGISTRATION_CLOSED','Registrations are currently closed. Contact the BKG CLASSES office for assistance');
    const token=req.get('X-Registration-Token'),idempotencyKey=req.get('Idempotency-Key');
    if(!validToken(token)||!/^[-a-zA-Z0-9]{20,80}$/.test(idempotencyKey||''))throw fail(400,'INVALID_REQUEST','Invalid registration session. Reload the form and try again');
    if(Object.keys(req.body).some(k=>!['details','consent'].includes(k))||req.body.consent!=='true')throw fail(400,'CONSENT_REQUIRED','Confirm that the details are correct and you have guardian permission');
    let details;try{details=JSON.parse(req.body.details);}catch{throw fail(400,'INVALID_PROFILE','Invalid student details');}
    const selectedSchoolId=details?.schoolId;if(details&&typeof details==='object'){details={...details};delete details.schoolId;}
    const profile=validateProfile(details,{requireFamilyDetails:true});
    if(!settings.classes.includes(profile.className))throw fail(400,'CLASS_NOT_ELIGIBLE','Registration is not open for this class');
    const previous=await TalentRegistration.findOne({idempotencyKey}).select('+accessTokenHash +credentialCiphertext').populate('currentPaymentId');
    if(previous){if(previous.accessTokenHash!==tokenHash(token))throw fail(409,'REGISTRATION_CONFLICT','Registration session conflict');return res.json({data:{registration:publicTalentRecord(previous)}});}
    if(await resumeDuplicate(profile,res))return;
    const issued=await issueStudentCredentials(settingsConfig);
    const documents=Object.values(req.files||{}).some(files=>files.length)?await saveTalentFiles(req.files,settingsConfig,false):[],session=await mongoose.startSession();let result;
    try{
      for(let numberAttempt=0;numberAttempt<5;numberAttempt++){try{await session.withTransaction(async()=>{
        const reference=config.registrationIdFactory?config.registrationIdFactory():createRegistrationId();
        const [student]=await Student.create([{name:profile.name,email:profile.email,mobile:profile.mobile,source:'talent',status:'inactive'}],{session});
        [result]=await TalentRegistration.create([{registrationId:reference,checkoutReference:reference,numberAfterPayment:true,studentId:student._id,amountPaise:settingsFee(settings),...await schoolFields(profile,session,selectedSchoolId),profile,fingerprint:fingerprint(profile),nameKey:normalizeName(profile.name),schoolKey:normalizeName(profile.schoolName),accessTokenHash:tokenHash(token),passwordHash:issued.passwordHash,credentialCiphertext:issued.credentialCiphertext,credentialsAfterPayment:true,idempotencyKey,documents,consentAt:new Date()}],{session});
        await AuditLog.create([{action:'talent-form-submitted',resource:'talent-exam',recordId:result.registrationId}],{session});
      });break;}catch(error){if(error.code===11000&&(error.keyPattern?.registrationId||error.keyPattern?.identity||error.keyPattern?.branch)&&numberAttempt<4)continue;throw error;}}
    }catch(error){await removeTalentFiles(documents);if(error.code===11000&&error.keyPattern?.registrationId)throw fail(503,'REGISTRATION_RETRY','Registration could not be saved. Please try again');if(error.code===11000){const replay=await TalentRegistration.findOne({idempotencyKey}).select('+accessTokenHash +credentialCiphertext');if(replay?.accessTokenHash===tokenHash(token))return res.json({data:{registration:publicTalentRecord(replay)}});if(await resumeDuplicate(profile,res))return;throw fail(409,'ALREADY_REGISTERED','A registration already exists for this student. Use your saved registration link or contact the BKG CLASSES office');}throw error;}
    finally{await session.endSession();}
    res.status(201).json({data:{registration:publicTalentRecord(result)}});
  });
  router.use('/registrations/:registrationId',async(req,_res,next)=>{
    const token=req.get('X-Registration-Token');
    if(!validRegistrationId(req.params.registrationId)||typeof token!=='string'||token.length>2000)throw fail(404,'REGISTRATION_NOT_FOUND','Registration could not be found');
    const session=validToken(token)?null:readStudentSession(token,config);
    if(!validToken(token)&&(!session||session.registrationId!==req.params.registrationId))throw fail(404,'REGISTRATION_NOT_FOUND','Registration could not be found');
    const filter=validToken(token)?serverFilter({$or:[{registrationId:req.params.registrationId},{checkoutReference:req.params.registrationId}],accessTokenHash:tokenHash(token)}):{_id:session.sub,registrationId:req.params.registrationId,credentialVersion:session.version};
    const reg=await TalentRegistration.findOne(filter).populate('currentPaymentId');
    if(!reg)throw fail(404,'REGISTRATION_NOT_FOUND','Registration could not be found');req.registration=reg;next();
  });
  router.get('/registrations/:registrationId',async(req,res)=>{const notifications=await TalentDelivery.find({registrationId:req.registration._id}).select('channel purpose status acceptedAt').sort({createdAt:-1}).limit(20).lean();const settings=await TalentSettings.findOne({key:'talent-search'}).lean();res.json({data:{registration:publicTalentRecord(req.registration),notifications,paymentMode:settingsConfig.keyId?.startsWith('rzp_live_')?'live':'test',paymentOnHold:!settings||settings.paymentHold!==false}});});
  router.get('/registrations/:registrationId/receipt',async(req,res)=>serveReceipt(req.registration,res));
  router.get('/registrations/:registrationId/admit-card',async(req,res)=>{
    const pdf=await studentAdmitCard(req.registration);
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="BKG-Admit-Card.pdf"','Cache-Control':'private, no-store'}).send(pdf);
  });
  router.get('/registrations/:registrationId/documents/:documentId',async(req,res)=>serveDocument(req.registration,req.params.documentId,res,settingsConfig));
  router.use(requireOrigin(config.origins));
  router.post('/registrations/:registrationId/credentials',limit(20),async(req,res)=>{
    if(Object.keys(req.body||{}).length)throw fail(400,'INVALID_REQUEST','This request does not accept credentials');
    if(req.registration.registrationStatus!=='REGISTRATION_CONFIRMED'||req.registration.paymentStatus!=='PAYMENT_SUCCESS')throw fail(402,'PAYMENT_REQUIRED','Complete payment to receive your student login details');
    // Initial password display is limited to the original private checkout session.
    const reg=validToken(req.get('X-Registration-Token'))?await TalentRegistration.findById(req.registration._id).select('+checkoutCredentialCiphertext +checkoutCredentialsExpiresAt'):req.registration;
    res.json({data:{credentials:credentialResponse(reg,settingsConfig)}});
  });
  router.post('/registrations/:registrationId/change-password',limit(5),async(req,res)=>{
    if(req.registration.credentialsAfterPayment&&!req.registration.confirmedAt)throw fail(402,'PAYMENT_REQUIRED','Complete payment before changing your student password');
    const {currentPassword,newPassword}=req.body||{};
    if(Object.keys(req.body||{}).some(key=>!['currentPassword','newPassword'].includes(key))||typeof currentPassword!=='string'||!currentPassword||Buffer.byteLength(currentPassword)>72||typeof newPassword!=='string'||newPassword.length<10||Buffer.byteLength(newPassword)>72)throw fail(400,'INVALID_PASSWORD','Enter your current password and a new password of at least 10 characters, up to 72 bytes');
    const reg=await TalentRegistration.findById(req.registration._id).select('+passwordHash');
    if((reg.credentialVersion||1)!==(req.registration.credentialVersion||1))throw fail(409,'PASSWORD_CHANGED','Your session changed. Sign in again');
    if(!await verifyStudentPassword(reg,currentPassword))throw fail(400,'INCORRECT_PASSWORD','Your current password is incorrect');
    if(await verifyStudentPassword(reg,newPassword))throw fail(400,'PASSWORD_UNCHANGED','Choose a different new password');
    const passwordHash=await bcrypt.hash(newPassword,12),version=(reg.credentialVersion||1)+1,session=await mongoose.startSession();let updated;
    try{await session.withTransaction(async()=>{
      updated=await TalentRegistration.findOneAndUpdate({_id:reg._id,passwordHash:reg.passwordHash},{$set:{passwordHash,credentialVersion:version,accessTokenHash:tokenHash(randomBytes(32).toString('base64url'))},$unset:{checkoutCredentialCiphertext:1,checkoutCredentialsExpiresAt:1,credentialCiphertext:1,passwordSetupHash:1,passwordSetupCiphertext:1,passwordSetupExpiresAt:1}},{session,returnDocument:'after'});
      if(!updated)throw fail(409,'PASSWORD_CHANGED','Your password changed in another session. Sign in again');
      await TalentDelivery.updateMany(serverFilter({registrationId:reg._id,purpose:'credentials',status:{$in:['pending','not_configured','failed']}}),{$set:{status:'failed',lastErrorCode:'CREDENTIALS_SUPERSEDED'}},{session});
      await TalentDelivery.create([{key:reg.id+':password-change:'+version,registrationId:reg._id,channel:'email',purpose:'password_changed'}],{session});
      await AuditLog.create([{action:'student-password-changed',resource:'talent-exam',recordId:reg.registrationId}],{session});
    });}finally{await session.endSession();}
    res.json({data:{registrationId:updated.registrationId,accessToken:createStudentSession(updated,config),expiresIn:3600,message:'Password changed successfully. Use your new password next time you sign in.'}});
  });
  router.post('/registrations/:registrationId/order',limit(12),async(req,res)=>{
    if(req.body&&Object.keys(req.body).length)throw fail(400,'INVALID_ORDER','The registration amount is set by the server');
    const settings=await TalentSettings.findOne({key:'talent-search'});
    if(!canPay(settings,settingsConfig))throw fail(409,'PAYMENT_ON_HOLD','Online payments are currently on hold. Your registration is saved; return using your private link when payments open');
    const order=await ensureTalentOrder(req.registration._id,gateway);
    res.json({data:{order:{id:order.id,order_id:order.id,amount:order.amount,currency:'INR'},keyId:settingsConfig.keyId,schoolName:settings.schoolName}});
  });
  router.post('/registrations/:registrationId/verify',limit(30),async(req,res)=>{
    const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body||{};
    if([razorpay_order_id,razorpay_payment_id,razorpay_signature].some(value=>typeof value!=='string'||!value))throw fail(400,'MISSING_PAYMENT_FIELDS','Payment ID, order ID and signature are required');
    if(!req.registration.orderId||razorpay_order_id!==req.registration.orderId||typeof razorpay_payment_id!=='string'||!signatureMatches(req.registration.orderId+'|'+razorpay_payment_id,razorpay_signature,settingsConfig.keySecret))throw fail(400,'INVALID_PAYMENT_SIGNATURE','Payment could not be verified');
    await syncTalentPayment(razorpay_payment_id,gateway,'checkout',req.registration._id);
    const reg=await TalentRegistration.findById(req.registration._id).populate('currentPaymentId');res.json({data:{registration:publicTalentRecord(reg)}});
  });
  router.post('/registrations/:registrationId/reconcile',limit(12),async(req,res)=>{await reconcileTalentRegistration(req.registration,gateway);const reg=await TalentRegistration.findById(req.registration._id).populate('currentPaymentId');res.json({data:{registration:publicTalentRecord(reg)}});});
  return router;
}
export function talentWebhookRoute(config){return [express.raw({type:'application/json',limit:'256kb'}),async(req,res)=>{if(!Buffer.isBuffer(req.body))throw fail(400,'INVALID_WEBHOOK','Expected JSON payload');await handleTalentWebhook(req.body,req.get('X-Razorpay-Signature'),req.get('X-Razorpay-Event-Id'),config.talent||{},config.talentGateway||razorpayGateway(config.talent||{}));res.json({received:true});}];}
export function talentFilter(query,schoolIds){
  const filter={};
  for(const key of ['q','className','subject','schoolId','school','district','paymentStatus','registrationStatus','paymentFrom','paymentTo','from','to','ids'])if(query[key]!==undefined&&typeof query[key]!=='string')throw fail(400,'INVALID_FILTER','Invalid filter');
  if(query.q){if(query.q.length>180)throw fail(400,'INVALID_FILTER','Search is too long');const regex=query.q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');filter.$or=[{'profile.name':{$regex:regex,$options:'i'}},{registrationId:{$regex:regex,$options:'i'}},{'profile.mobile':{$regex:regex}},{'profile.parentMobile':{$regex:regex}}];}
  if(query.className){if(!TALENT_RECORD_CLASSES.includes(query.className))throw fail(400,'INVALID_FILTER','Invalid class');filter['profile.className']=query.className;}
  if(query.subject){if(!TALENT_SUBJECTS.includes(query.subject))throw fail(400,'INVALID_FILTER','Select Biology, Mathematics or Commerce');filter['profile.subject']=query.subject;}
  if(query.schoolId){if(!/^[a-f0-9]{24}$/.test(query.schoolId))throw fail(400,'INVALID_FILTER','Invalid school ID');filter.schoolId=new mongoose.Types.ObjectId(query.schoolId);}
  if(query.school&&!query.schoolId){if(query.school.length>250)throw fail(400,'INVALID_FILTER','Invalid school');filter.schoolKey=normalizeName(query.school);if(schoolIds?.length){delete filter.schoolKey;filter.schoolId={$in:schoolIds};}}
  if(query.district){if(query.district.length>100)throw fail(400,'INVALID_FILTER','Invalid district');filter['profile.district']={$regex:'^'+query.district.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$',$options:'i'};}
  if(query.paymentStatus){if(!PAYMENT_STATUSES.includes(query.paymentStatus))throw fail(400,'INVALID_FILTER','Invalid payment status');filter.paymentStatus=query.paymentStatus;}
  if(query.registrationStatus){if(!['FORM_SUBMITTED','REGISTRATION_CONFIRMED'].includes(query.registrationStatus))throw fail(400,'INVALID_FILTER','Invalid registration status');filter.registrationStatus=query.registrationStatus;}
  for(const key of ['paymentFrom','paymentTo'])if(query[key]){const value=query[key];const parsed=new Date(value+'T00:00:00+05:30');if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(parsed.getTime())||new Date(parsed.getTime()+19800000).toISOString().slice(0,10)!==value)throw fail(400,'INVALID_FILTER','Invalid payment date');filter.confirmedAt||={};filter.confirmedAt[key==='paymentFrom'?'$gte':'$lt']=key==='paymentFrom'?parsed:new Date(parsed.getTime()+86400000);}
  if(filter.confirmedAt?.$gte&&filter.confirmedAt?.$lt&&filter.confirmedAt.$gte>=filter.confirmedAt.$lt)throw fail(400,'INVALID_FILTER','Invalid payment date range');
  for(const key of ['from','to'])if(query[key]){if(!/^\d{4}-\d{2}-\d{2}$/.test(query[key]))throw fail(400,'INVALID_FILTER','Invalid date range');const date=new Date(query[key]+'T00:00:00+05:30');if(!Number.isFinite(date.getTime())||new Date(date.getTime()+19800000).toISOString().slice(0,10)!==query[key])throw fail(400,'INVALID_FILTER','Invalid date');filter.createdAt||={};filter.createdAt[key==='from'?'$gte':'$lt']=key==='from'?date:new Date(date.getTime()+86400000);}
  if(query.ids){const ids=query.ids.split(',');if(ids.length>2000||ids.some(id=>!validRegistrationId(id)))throw fail(400,'INVALID_FILTER','Invalid selected records');filter.registrationId={$in:ids};}
  if(filter.createdAt?.$gte&&filter.createdAt?.$lt&&filter.createdAt.$gte>=filter.createdAt.$lt)throw fail(400,'INVALID_FILTER','Start date must not follow the end date');
  return filter;
}
async function reportRows(filter){
  const session=await mongoose.startSession();let rows;
  try{await session.withTransaction(async()=>{
    const regs=await TalentRegistration.find(serverFilter(filter)).session(session).sort({createdAt:1}).limit(25001).populate('currentPaymentId').lean();
    if(regs.length>25000)throw fail(413,'REPORT_TOO_LARGE','Use date or class filters to export at most 25,000 registrations at a time');
    const ledger=await TalentPayment.aggregate([{$match:{kind:'talent',registrationId:{$in:regs.map(r=>r._id)},status:{$in:['captured','refunded']}}},{$group:{_id:'$registrationId',gross:{$sum:'$amountPaise'},refund:{$sum:'$refundAmountPaise'}}}]).session(session);
    const amounts=new Map(ledger.map(row=>[String(row._id),row]));rows=regs.map(reg=>{const amount=amounts.get(String(reg._id));return {...reg,grossPaise:amount?.gross||0,refundedPaise:amount?.refund||0,netPaise:(amount?.gross||0)-(amount?.refund||0)};});
  },{readConcern:{level:'snapshot'}});}finally{await session.endSession();}return rows;
}
export function talentAdminRoutes(config){
  const router=Router(),gateway=config.talentGateway||razorpayGateway(config.talent||{});
  router.use(requireAuth(config),(req,_res,next)=>['super_admin','admin','examination_manager'].includes(req.auth.user.role)?next():next(fail(403,'FORBIDDEN','Talent exam access is not assigned to your role')));
  router.use(async(req,_res,next)=>{
    if(typeof req.query.school==='string'&&req.query.school.length<=250){
      const matches=await School.find({keys:masterSchoolKey(req.query.school)}).select('_id mergedInto').lean();
      const roots=[];for(let school of matches){while(school.mergedInto){const parent=await School.findById(school.mergedInto).select('_id mergedInto').lean();if(!parent)break;school=parent;}roots.push(String(school._id));}
      req.schoolIds=[...new Set(roots)].map(v=>new mongoose.Types.ObjectId(v));
    }
    next();
  });
  router.use('/offline',offlineExamRoutes(config));
  router.get('/settings',async(_req,res)=>{const settings=await TalentSettings.findOne({key:'talent-search'}).lean();res.json({data:{settings,configuration:{paymentConfigured:gatewayReady(config.talent||{}),webhookConfigured:!!config.talent?.webhookSecret,storageConfigured:/^[a-f0-9]{64}$/i.test(config.talent?.fileKey||''),mode:config.talent?.keyId?.startsWith('rzp_live_')?'live':'test',emailProvider:emailProvider(config.talent||{}),emailConfigured:emailReady(config.talent||{}),smsConfigured:!!(config.talent?.twilioSid&&config.talent?.twilioToken&&config.talent?.twilioFrom)},feePaise:settingsFee(settings)}});});
  router.get('/dashboard',async(_req,res)=>{
    const [totals,classes,schools,ledger,failedTransactions,pendingTransactions,duplicates]=await Promise.all([
      TalentRegistration.aggregate([{$group:{_id:null,total:{$sum:1},successful:{$sum:{$cond:[{$eq:['$registrationStatus','REGISTRATION_CONFIRMED']},1,0]}},pending:{$sum:{$cond:[{$eq:['$paymentStatus','PAYMENT_PENDING']},1,0]}},failed:{$sum:{$cond:[{$eq:['$paymentStatus','PAYMENT_FAILED']},1,0]}},refunded:{$sum:{$cond:[{$eq:['$paymentStatus','PAYMENT_REFUNDED']},1,0]}}}}]),
      TalentRegistration.aggregate([{$group:{_id:'$profile.className',registrations:{$sum:1}}},{$sort:{_id:1}}]),
      TalentRegistration.aggregate([{$group:{_id:{$ifNull:['$schoolId','$schoolKey']},label:{$first:'$profile.schoolName'},registrations:{$sum:1}}},{$lookup:{from:'schools',localField:'_id',foreignField:'_id',as:'master'}},{$set:{label:{$ifNull:[{$arrayElemAt:['$master.name',0]},'$label']}}},{$sort:{registrations:-1}},{$limit:15}]),
      TalentPayment.aggregate([{$match:{kind:'talent',status:{$in:['captured','refunded']}}},{$group:{_id:null,gross:{$sum:'$amountPaise'},refund:{$sum:'$refundAmountPaise'},successfulPayments:{$sum:{$cond:[{$eq:['$status','captured']},1,0]}}}}]),
      TalentPayment.countDocuments({kind:'talent',status:'failed'}),TalentPayment.countDocuments(serverFilter({kind:'talent',status:{$in:['created','authorized']}})),TalentRegistration.countDocuments({requiresReview:true}),
    ]);
    const day=new Date(Date.now()+19800000).toISOString().slice(0,10),start=new Date(day+'T00:00:00+05:30'),month=new Date(day.slice(0,7)+'-01T00:00:00+05:30');
    const [todayRegistrations,monthRegistrations]=await Promise.all([TalentRegistration.countDocuments(serverFilter({createdAt:{$gte:start,$lt:new Date(start.getTime()+86400000)}})),TalentRegistration.countDocuments(serverFilter({createdAt:{$gte:month,$lt:new Date()}}))]);
    const t=totals[0]||{},money=ledger[0]||{};res.json({data:{totals:{todayRegistrations,monthRegistrations,registrations:t.total||0,successfulRegistrations:t.successful||0,successfulPayments:money.successfulPayments||0,pendingPayments:t.pending||0,failedPayments:t.failed||0,refundedPayments:t.refunded||0,failedTransactions,pendingTransactions,requiresReview:duplicates,grossRevenuePaise:money.gross||0,refundedPaise:money.refund||0,totalRevenuePaise:(money.gross||0)-(money.refund||0)},classWise:classes.map(r=>({className:r._id,registrations:r.registrations})),schoolWise:schools.map(r=>({school:r.label,registrations:r.registrations}))}});
  });
  router.get('/registrations',async(req,res)=>{
    const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)throw fail(400,'INVALID_PAGE','Invalid page');
    const filter=serverFilter(talentFilter(req.query,req.schoolIds));const [rows,total]=await Promise.all([TalentRegistration.find(filter).sort({createdAt:-1,_id:-1}).skip((page-1)*20).limit(20).populate('currentPaymentId').lean(),TalentRegistration.countDocuments(filter)]);
    res.json({data:{items:rows.map(publicTalentRecord),total,page,pageSize:20}});
  });
  router.get('/payments',async(req,res)=>{
    const page=Number(req.query.page||1);if(!Number.isSafeInteger(page)||page<1||page>100000)throw fail(400,'INVALID_PAGE','Invalid page');
    const filter=serverFilter(talentFilter(req.query,req.schoolIds));const [regs,total]=await Promise.all([TalentRegistration.find(filter).select('registrationId profile.name orderId paymentStatus amountPaise currentPaymentId createdAt').sort({createdAt:-1}).skip((page-1)*20).limit(20).populate('currentPaymentId').lean(),TalentRegistration.countDocuments(filter)]);
    res.json({data:{items:regs.map(r=>({registrationId:r.registrationId,studentName:r.profile.name,orderId:r.orderId||'',amountPaise:r.amountPaise,method:r.currentPaymentId?.method||'',transactionId:r.currentPaymentId?.gatewayPaymentId||'',status:r.paymentStatus,paymentVerifiedAt:r.currentPaymentId?.verifiedAt,refundAmountPaise:r.currentPaymentId?.refundAmountPaise||0})),total,page,pageSize:20}});
  });
  router.get('/duplicates',async(_req,res)=>{const items=await TalentRegistration.aggregate([{$group:{_id:{name:'$nameKey',dob:'$profile.dateOfBirth',school:{$ifNull:['$schoolId','$schoolKey']}},count:{$sum:1},registrationIds:{$push:'$registrationId'}}},{$match:{count:{$gt:1}}},{$limit:100}]);res.json({data:{items}});});
  router.get('/export-fields',(_req,res)=>res.json({data:{fields:exportFields}}));
  router.get('/export',limit(12),async(req,res)=>{if(req.query.fields!==undefined||req.query.format!==undefined){const fields=selectedFields(req.query.fields),format=req.query.format;if(!['xlsx','pdf'].includes(format))throw fail(400,'INVALID_FORMAT','Choose Excel or PDF');const rows=await reportRows(talentFilter(req.query,req.schoolIds));const buffer=format==='pdf'?await customPdf(rows,fields):await customExcel(rows,fields);await AuditLog.create({actor:req.auth.user._id,action:'talent-selected-export',resource:'talent-exam',details:{count:rows.length,format,fields:fields.map(([key])=>key)}});return res.set({'Content-Type':format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="BKG-Students.'+format+'"','Cache-Control':'private, no-store'}).send(buffer);}const rows=await reportRows(talentFilter(req.query,req.schoolIds)),workbook=await talentWorkbook(rows);const buffer=await talentWorkbookBuffer(workbook);await AuditLog.create({actor:req.auth.user._id,action:'talent-excel-export',resource:'talent-exam',details:{count:rows.length}});res.set({'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="BKG-Talent-Search-Report.xlsx"','Cache-Control':'private, no-store'}).send(Buffer.from(buffer));});
  router.use('/registrations/:registrationId',async(req,_res,next)=>{if(!validRegistrationId(req.params.registrationId))throw fail(404,'NOT_FOUND','Registration not found');req.registration=await TalentRegistration.findOne({registrationId:req.params.registrationId}).populate('currentPaymentId');if(!req.registration)throw fail(404,'NOT_FOUND','Registration not found');next();});
  router.get('/registrations/:registrationId',async(req,res)=>{const [payments,notifications]=await Promise.all([TalentPayment.find({kind:'talent',registrationId:req.registration._id}).sort({gatewayCreatedAt:-1}).lean(),TalentDelivery.find({registrationId:req.registration._id}).sort({createdAt:-1}).select('channel purpose status providerId acceptedAt lastErrorCode createdAt').lean()]);res.json({data:{registration:publicTalentRecord(req.registration),payments,notifications}});});
  router.get('/registrations/:registrationId/receipt',async(req,res)=>serveReceipt(req.registration,res));
  router.get('/registrations/:registrationId/documents/:documentId',async(req,res)=>serveDocument(req.registration,req.params.documentId,res,config.talent||{}));
  router.use(requireOrigin(config.origins),requireCsrf);
  router.post('/payment-check',limit(3,60000),async(req,res)=>{
    if(req.auth.user.role==='examination_manager')throw fail(403,'FORBIDDEN','Only an Admin can check payment configuration');
    if(Object.keys(req.body||{}).length)throw fail(400,'INVALID_REQUEST','This check does not accept payment details or credentials');
    // Read-only authentication check: no order, registration or charge is created.
    await verifyPaymentConnection(gateway);
    res.json({data:{success:true,mode:config.talent?.keyId?.startsWith('rzp_live_')?'live':'test',message:'Razorpay connection verified. No payment was created or charged.'}});
  });
  router.post('/email-check',limit(3,60000),async(req,res)=>{
    if(req.auth.user.role==='examination_manager')throw fail(403,'FORBIDDEN','Only an Admin can check email configuration');
    if(Object.keys(req.body||{}).length)throw fail(400,'INVALID_REQUEST','This check does not accept email addresses or credentials');
    const result=await verifyTalentEmail(config.talent||{});
    res.json({data:result});
  });
  router.patch('/settings/fee',async(req,res)=>{
    if(req.auth.user.role==='examination_manager')throw fail(403,'FORBIDDEN','Only an Admin can change the registration fee');
    const {feePaise,version}=req.body||{};
    if(Object.keys(req.body||{}).some(key=>!['feePaise','version'].includes(key))||!Number.isSafeInteger(version))throw fail(400,'INVALID_VERSION','Reload exam settings');
    const input=settingsInput({feePaise});
    const updated=await TalentSettings.findOneAndUpdate({key:'talent-search',version},{$set:{...input,updatedBy:req.auth.user._id},$inc:{version:1}},{returnDocument:'after',runValidators:true});
    if(!updated)throw fail(409,'SETTINGS_CONFLICT','Settings changed in another editor. Reload before saving');
    await AuditLog.create({actor:req.auth.user._id,action:'talent-fee-update',resource:'talent-exam',details:{feePaise,previousVersion:version}});
    res.json({data:{settings:updated}});
  });
  router.put('/settings',async(req,res)=>{
    if(req.auth.user.role==='examination_manager')throw fail(403,'FORBIDDEN','Only an Admin can change examination settings');
    const {settings,version}=req.body||{};if(!Number.isSafeInteger(version))throw fail(400,'INVALID_VERSION','Reload exam settings');const input=settingsInput(settings);
    const current=await TalentSettings.findOne({key:'talent-search'});const merged={...current.toObject(),...input};
    if(current.version!==version)throw fail(409,'SETTINGS_CONFLICT','Settings changed in another editor. Reload before saving');
    if(merged.registrationClosesAt&&merged.registrationOpensAt&&merged.registrationClosesAt<merged.registrationOpensAt)throw fail(400,'INVALID_DATES','Registration close date must follow the open date');
    if(merged.reportingTime&&merged.examDate&&merged.reportingTime>merged.examDate)throw fail(400,'INVALID_DATES','Reporting time must not follow the examination start time');
    if(merged.examDate&&merged.registrationClosesAt&&merged.examDate<merged.registrationClosesAt)throw fail(400,'INVALID_DATES','The examination date must not be before registration closes');
    if(merged.registrationOpen&&!/^[a-f0-9]{64}$/i.test(config.talent?.fileKey||''))throw fail(400,'STORAGE_NOT_READY','Configure private document storage before opening registrations');
    if(merged.registrationOpen&&merged.registrationClosesAt&&merged.registrationClosesAt<new Date())throw fail(400,'REGISTRATION_EXPIRED','Registration closing time has passed. Choose a future closing time or clear it to keep registration open without a deadline');
    if(paymentActivationRequired(current,input,config.talent||{}))await verifyPaymentConnection(gateway);
    const updated=await TalentSettings.findOneAndUpdate({key:'talent-search',version},{$set:{...input,updatedBy:req.auth.user._id},$inc:{version:1}},{returnDocument:'after',runValidators:true});if(!updated)throw fail(409,'SETTINGS_CONFLICT','Settings changed in another editor. Reload before saving');await AuditLog.create({actor:req.auth.user._id,action:'talent-settings-update',resource:'talent-exam',details:{changedFields:Object.keys(input)}});res.json({data:{settings:updated}});
  });
  router.patch('/registrations/:registrationId',async(req,res)=>{
    const {profile,revision}=req.body||{},input=validateProfile(profile,{allowLegacyClass:profile?.className===req.registration.profile.className});if(!Number.isSafeInteger(revision))throw fail(400,'INVALID_REVISION','Reload the registration');
    const session=await mongoose.startSession();let updated;try{await session.withTransaction(async()=>{
      updated=await TalentRegistration.findOneAndUpdate({_id:req.registration._id,revision},{$set:{...await schoolFields(input,session,input.schoolName===req.registration.profile.schoolName&&req.registration.schoolId?String(req.registration.schoolId):undefined),originalSchoolName:req.registration.originalSchoolName||req.registration.profile.schoolName,profile:input,fingerprint:fingerprint(input),nameKey:normalizeName(input.name),schoolKey:normalizeName(input.schoolName)},$inc:{revision:1}},{session,returnDocument:'after',runValidators:true});if(!updated)throw fail(409,'RECORD_CHANGED','Registration changed. Reload before editing');
      await Student.updateOne({_id:updated.studentId,source:'talent'},{$set:{name:input.name,email:input.email,mobile:input.mobile}},{session});
      await AuditLog.create([{actor:req.auth.user._id,action:'talent-student-edit',resource:'talent-exam',recordId:updated.registrationId,details:{changes:Object.fromEntries(Object.keys(input).filter(k=>input[k]!==req.registration.profile[k]).map(k=>[k,{before:req.registration.profile[k],after:input[k]}])),previousRevision:revision}}],{session});
    });}finally{await session.endSession();}await updated.populate('currentPaymentId');res.json({data:{registration:publicTalentRecord(updated)}});
  });
  router.post('/registrations/:registrationId/reconcile',limit(20),async(req,res)=>{await reconcileTalentRegistration(req.registration,gateway);await AuditLog.create({actor:req.auth.user._id,action:'talent-payment-reconcile',resource:'talent-exam',recordId:req.registration.registrationId});res.json({data:{registration:publicTalentRecord(await TalentRegistration.findById(req.registration._id).populate('currentPaymentId'))}});});
  router.post('/registrations/:registrationId/retry-login-email',limit(5,3600000),async(req,res)=>{
    if(req.registration.registrationStatus!=='REGISTRATION_CONFIRMED'||req.registration.paymentStatus!=='PAYMENT_SUCCESS')throw fail(409,'PAYMENT_REQUIRED','Login details are sent only after successful payment');
    let reg=await TalentRegistration.findById(req.registration._id).select('+credentialCiphertext +passwordHash');
    if(!reg.passwordHash){
      const issued=await issueStudentCredentials(config.talent||{});
      await TalentRegistration.updateOne(serverFilter({_id:reg._id,passwordHash:{$exists:false}}),{$set:{passwordHash:issued.passwordHash,credentialCiphertext:issued.credentialCiphertext,credentialVersion:1}});
      reg=await TalentRegistration.findById(reg._id).select('+credentialCiphertext');
    }
    if(!reg.credentialCiphertext){const setup=createPasswordSetup(config.talent);const {token,...fields}=setup;await TalentRegistration.updateOne({_id:reg._id},{$set:fields});}
    await TalentDelivery.updateOne({key:reg.id+':credentials:email'},{$set:{status:'pending'},$setOnInsert:{registrationId:reg._id,purpose:'credentials',channel:'email'}},{upsert:true});
    await AuditLog.create({actor:req.auth.user._id,action:'student-login-email-retry',resource:'talent-exam',recordId:reg.registrationId});res.status(202).json({data:{message:'Login email queued. Check provider status in the notification history'}});
  });
  router.post('/registrations/:registrationId/resend',limit(10,3600000),async(req,res)=>{if(req.registration.registrationStatus!=='REGISTRATION_CONFIRMED')throw fail(409,'NOT_CONFIRMED','Only confirmed registrations can receive a confirmation');await enqueueTalentConfirmation(req.registration,{resend:true});await AuditLog.create({actor:req.auth.user._id,action:'talent-confirmation-resend',resource:'talent-exam',recordId:req.registration.registrationId});res.status(202).json({data:{status:'queued',message:'Confirmation queued. Check provider status in the notification history'}});});
  return router;
}
