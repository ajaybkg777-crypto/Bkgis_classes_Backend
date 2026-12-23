import {serverFilter} from '../utils/serverFilter.js';
import {School} from './School.js';
import { registrationIdPattern } from '../services/talentIdentifiers.js';
import mongoose from 'mongoose';
import { LEGACY_TALENT_FEE,DEFAULT_TALENT_FEE,MAX_TALENT_FEE } from '../config/talentFee.js';
const {Schema}=mongoose, oid=Schema.Types.ObjectId;
const options={timestamps:true,strict:'throw'};
// Legacy registrations retain their original price. New fees come from exam settings.
export const TALENT_FEE=LEGACY_TALENT_FEE;
export const TALENT_CLASSES=['4','5','6','7','8','9','10','11','12'];
// Retain valid historical student records when eligibility changes.
export const TALENT_RECORD_CLASSES=['1','2','3',...TALENT_CLASSES];
export const TALENT_SUBJECTS=['Biology','Mathematics','Commerce'];
export const PAYMENT_STATUSES=['PAYMENT_PENDING','PAYMENT_SUCCESS','PAYMENT_FAILED','PAYMENT_REFUNDED'];
export const profileFields={
  fatherName:{type:String,required:true,maxlength:180},motherName:{type:String,required:true,maxlength:180},
  fatherOccupation:{type:String,maxlength:180},motherOccupation:{type:String,maxlength:180},
  fatherMobile:{type:String,maxlength:10},motherMobile:{type:String,maxlength:10},
  fatherEmail:{type:String,maxlength:254},motherEmail:{type:String,maxlength:254},
  dateOfBirth:{type:String,required:true},gender:{type:String,enum:['Male','Female','Other'],required:true},
  className:{type:String,enum:TALENT_RECORD_CLASSES,required:true},schoolName:{type:String,required:true,maxlength:250},
  // API validation requires a subject for new Class 11/12 forms; historical records remain readable.
  subject:{type:String,enum:['',...TALENT_SUBJECTS],default:''},
  board:{type:String,required:true,maxlength:80},parentMobile:{type:String,required:true,maxlength:10},
  state:{type:String,required:true,maxlength:100},district:{type:String,required:true,maxlength:100},
  city:{type:String,required:true,maxlength:120},address:{type:String,required:true,maxlength:1000},pinCode:{type:String,required:true,maxlength:6},
};
const settingsSchema=new Schema({
  key:{type:String,default:'talent-search',unique:true},version:{type:Number,default:1},
  title:{type:String,default:'BKG Talent Search Examination',maxlength:180},
  schoolName:{type:String,default:'BKG CLASSES',maxlength:180},
  introduction:{type:String,default:'Register for the BKG Talent Search Examination for students in Classes 4 to 12.',maxlength:10000},
  objectives:{type:String,default:'',maxlength:10000},eligibility:{type:String,default:'Students studying in Classes 4 to 12.',maxlength:10000},
  classes:{type:[String],default:TALENT_CLASSES,validate:v=>v.length>0&&v.every(c=>TALENT_CLASSES.includes(c))},
  syllabus:{type:[{_id:false,className:String,topics:String}],default:[]},
  pattern:{type:String,default:'',maxlength:10000},instructions:{type:String,default:'',maxlength:10000},
  examinationMode:{type:String,enum:['OFFLINE'],default:'OFFLINE'},
  examinationCentre:{type:String,default:'',maxlength:1000},reportingTime:{type:Date,default:null},
  paymentHold:{type:Boolean,default:true},
  feePaise:{type:Number,min:100,max:MAX_TALENT_FEE,validate:Number.isSafeInteger,default:DEFAULT_TALENT_FEE},
  importantDates:{type:[{_id:false,label:String,value:String}],default:[]},
  registrationOpen:{type:Boolean,default:false},registrationOpensAt:{type:Date,default:null},registrationClosesAt:{type:Date,default:null},examDate:{type:Date,default:null},
  contactPhone:{type:String,default:'9203171375',maxlength:20},contactEmail:{type:String,default:'ajaybkg777@gmail.com',maxlength:254},
  contactAddress:{type:String,default:'Khargone, Madhya Pradesh',maxlength:1000},
  requireAdditionalDocument:{type:Boolean,default:false},additionalDocumentLabel:{type:String,default:'Supporting document',maxlength:180},
  updatedBy:{type:oid,ref:'AdminUser'},
},{...options,collection:'exam_settings'});
export const TalentSettings=mongoose.model('TalentSettings',settingsSchema);
const documentSchema=new Schema({id:{type:String,required:true},type:{type:String,enum:['photograph','document'],required:true},diskName:{type:String,required:true},mime:{type:String,required:true},name:{type:String,required:true},size:{type:Number,required:true}},{_id:false,strict:'throw'});
const registrationSchema=new Schema({
  registrationId:{type:String,required:true,unique:true,match:registrationIdPattern},examKey:{type:String,required:true,default:'talent-search'},
  checkoutReference:{type:String,index:{unique:true,sparse:true}},
  numberAfterPayment:{type:Boolean,default:false},
  registrationSequence:{type:Number,min:1,validate:Number.isSafeInteger,index:{unique:true,sparse:true}},
  schoolId:{type:oid,ref:'School',index:true},originalSchoolName:{type:String,maxlength:250},
  studentId:{type:oid,ref:'Student',required:true},
  profile:{name:{type:String,required:true,maxlength:180},mobile:{type:String,required:true,maxlength:10},email:{type:String,required:true,maxlength:254},...profileFields},
  fingerprint:{type:String,required:true},nameKey:{type:String,required:true},schoolKey:{type:String,required:true},
  accessTokenHash:{type:String,required:true,select:false},idempotencyKey:{type:String,required:true,unique:true},
  passwordHash:{type:String,select:false},credentialCiphertext:{type:String,select:false},credentialVersion:{type:Number,default:1},
  credentialsAfterPayment:{type:Boolean,default:false},
  checkoutCredentialCiphertext:{type:String,select:false},checkoutCredentialsExpiresAt:{type:Date,select:false,index:true},
  passwordSetupHash:{type:String,select:false},passwordSetupCiphertext:{type:String,select:false},passwordSetupExpiresAt:{type:Date,select:false},
  paymentRecoveryHash:{type:String,select:false,index:{unique:true,sparse:true}},paymentRecoveryExpiresAt:{type:Date,select:false},paymentRecoveryRequestedAt:{type:Date,select:false},
  registrationStatus:{type:String,enum:['FORM_SUBMITTED','REGISTRATION_CONFIRMED'],default:'FORM_SUBMITTED',index:true},
  paymentStatus:{type:String,enum:PAYMENT_STATUSES,default:'PAYMENT_PENDING',index:true},
  amountPaise:{type:Number,min:100,max:MAX_TALENT_FEE,validate:Number.isSafeInteger,default:LEGACY_TALENT_FEE},currency:{type:String,enum:['INR'],default:'INR'},
  orderId:{type:String,index:{unique:true,sparse:true}},orderState:{type:String,enum:['none','creating','ready','uncertain'],default:'none'},orderLeaseUntil:Date,
  currentPaymentId:{type:oid,ref:'TalentPayment'},confirmedAt:Date,refundAmountPaise:{type:Number,default:0},
  lastReconciledAt:{type:Date,default:null},
  documents:{type:[documentSchema],default:[]},consentAt:{type:Date,required:true},
  requiresReview:{type:Boolean,default:false},revision:{type:Number,default:1},
},{...options,collection:'registrations'});
registrationSchema.index({examKey:1,fingerprint:1},{unique:true});
registrationSchema.index({'profile.className':1,createdAt:-1});registrationSchema.index({'profile.district':1,createdAt:-1});registrationSchema.index({schoolKey:1});
// Canonical display names flow through existing exports, receipts and admin tables.
async function canonicalSchools(rows){
  const list=(Array.isArray(rows)?rows:[rows]).filter(r=>r?.profile),ids=[...new Set(list.map(r=>r.schoolId?.toString()).filter(Boolean))];
  if(!ids.length)return;
  const schools=await School.find(serverFilter({_id:{$in:ids}})).session(this.getOptions().session||null).lean(),names=new Map(schools.map(s=>[String(s._id),s.name]));
  for(const row of list)if(names.has(String(row.schoolId))&&row.profile){row.profile.schoolName=names.get(String(row.schoolId));}
}
registrationSchema.post('find',canonicalSchools);
registrationSchema.post('findOne',canonicalSchools);
export const TalentRegistration=mongoose.model('TalentRegistration',registrationSchema);
export const TalentRegistrationCounter=mongoose.model('TalentRegistrationCounter',new Schema({
  _id:{type:String},value:{type:Number,required:true,min:0,validate:Number.isSafeInteger},
},{...options,collection:'registration_counters'}));
const paymentSchema=new Schema({
  kind:{type:String,enum:['talent'],default:'talent',required:true},registrationId:{type:oid,ref:'TalentRegistration',required:true,index:true},studentId:{type:oid,ref:'Student',required:true},
  gatewayPaymentId:{type:String,required:true},orderId:{type:String,required:true,index:true},
  amountPaise:{type:Number,min:100,max:MAX_TALENT_FEE,validate:Number.isSafeInteger,required:true},currency:{type:String,enum:['INR'],required:true},
  status:{type:String,enum:['created','authorized','captured','failed','refunded'],required:true},
  method:{type:String,maxlength:60},refundAmountPaise:{type:Number,min:0,max:MAX_TALENT_FEE,validate:Number.isSafeInteger,default:0},gatewayCreatedAt:Date,
  verifiedAt:{type:Date,required:true},paidAt:Date,lastVerifiedAt:Date,source:{type:String,enum:['checkout','webhook','reconcile'],required:true},
},{...options,collection:'payments'});
paymentSchema.index({kind:1,gatewayPaymentId:1},{unique:true,partialFilterExpression:{kind:'talent'}});
export const TalentPayment=mongoose.model('TalentPayment',paymentSchema);
const eventSchema=new Schema({eventId:{type:String,required:true,unique:true},eventType:String,digest:String,status:{type:String,enum:['new','processing','processed','failed'],default:'new'},leaseUntil:Date,leaseOwner:String,attempts:{type:Number,default:0},processedAt:Date,lastErrorCode:String},{...options,collection:'talent_webhook_events'});
export const TalentWebhookEvent=mongoose.model('TalentWebhookEvent',eventSchema);
export const TalentDelivery=mongoose.model('TalentDelivery',new Schema({
  key:{type:String,required:true,unique:true},registrationId:{type:oid,ref:'TalentRegistration',required:true,index:true},channel:{type:String,enum:['email','sms'],required:true},
  purpose:{type:String,enum:['confirmation','credentials','password_changed','payment_resume'],default:'confirmation'},
  recoveryTokenCiphertext:{type:String,select:false},recoveryExpiresAt:{type:Date,select:false},
  status:{type:String,enum:['pending','sending','provider_accepted','not_configured','failed','unknown'],default:'pending'},
  providerId:String,attempts:{type:Number,default:0},leaseUntil:Date,lastErrorCode:String,acceptedAt:Date,
},{...options,collection:'talent_notification_deliveries'}));
