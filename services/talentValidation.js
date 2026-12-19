import { validTalentFee } from '../config/talentFee.js';
import { createHash } from 'node:crypto';
import { fail } from '../middleware/auth.js';
import { TALENT_CLASSES,TALENT_RECORD_CLASSES,TALENT_SUBJECTS } from '../models/TalentExam.js';
export const profileRules={
  name:['Student name',180],fatherName:["Father's name",180],motherName:["Mother's name",180],dateOfBirth:['Date of birth',10],gender:['Gender',12],className:['Class',2],schoolName:['School name',250],board:['Board',80],mobile:['Student mobile number',10],parentMobile:['Parent mobile number',10],email:['Email address',254],state:['State',100],district:['District',100],city:['City or village',120],address:['Complete address',1000],pinCode:['PIN code',6],
};
Object.assign(profileRules,{fatherOccupation:["Father's occupation",180],motherOccupation:["Mother's occupation",180],fatherMobile:["Father's contact number",10],motherMobile:["Mother's contact number",10],fatherEmail:["Father's email address",254],motherEmail:["Mother's email address",254]});
profileRules.subject=['Exam subject',16];
const familyFields=['fatherOccupation','motherOccupation','fatherMobile','motherMobile','fatherEmail','motherEmail'];
export function validateProfile(body,{requireFamilyDetails=false,allowLegacyClass=false}={}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!Object.hasOwn(profileRules,k)))throw fail(400,'INVALID_PROFILE','Invalid student details');
  // New forms collect the father's number once; retain the legacy contact field internally.
  if(body.parentMobile===undefined||body.parentMobile==='')body={...body,parentMobile:body.fatherMobile};
  const out={},errors={};
  for(const[key,[label,max]]of Object.entries(profileRules)){
    if(key==='subject'&&(body[key]===undefined||body[key]==='')){out.subject='';continue;}
    const value=body[key];if(familyFields.includes(key)&&(value===undefined||value==='')&&(!requireFamilyDetails||key.endsWith('Email')||key==='motherMobile')){if(value==='')out[key]='';continue;}if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f\x7f]/.test(value)){errors[key]=label+' is required and must be valid';continue;}out[key]=value.trim().normalize('NFKC');
  }
  if(out.email){out.email=out.email.toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))errors.email='Enter a valid email address';}
  for(const key of ['fatherEmail','motherEmail'])if(out[key]){out[key]=out[key].toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out[key]))errors[key]='Enter a valid email address';}
  for(const key of ['mobile','parentMobile','fatherMobile','motherMobile'])if(out[key]&&!/^[6-9]\d{9}$/.test(out[key]))errors[key]='Enter a valid 10-digit Indian mobile number';
  if(out.pinCode&&!/^[1-9]\d{5}$/.test(out.pinCode))errors.pinCode='Enter a valid 6-digit PIN code';
  if(out.className&&!(allowLegacyClass?TALENT_RECORD_CLASSES:TALENT_CLASSES).includes(out.className))errors.className='Select a class from 4 to 12';
  if(out.gender&&!['Male','Female','Other'].includes(out.gender))errors.gender='Select a valid gender';
  if(out.subject&&!TALENT_SUBJECTS.includes(out.subject))errors.subject='Select Biology, Mathematics or Commerce';
  if(['11','12'].includes(out.className)&&!out.subject)errors.subject='Select Biology, Mathematics or Commerce for Class 11 or 12';
  if(!['11','12'].includes(out.className))out.subject='';
  if(out.dateOfBirth){const d=new Date(out.dateOfBirth+'T00:00:00.000Z'),today=new Date().toISOString().slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(out.dateOfBirth)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==out.dateOfBirth||out.dateOfBirth<'1900-01-01'||out.dateOfBirth>=today)errors.dateOfBirth='Enter a valid past date of birth';}
  if(Object.keys(errors).length)throw Object.assign(fail(400,'INVALID_PROFILE','Please correct the highlighted student details'),{fields:errors});
  return out;
}
export const normalizeName=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const fingerprint=profile=>createHash('sha256').update([normalizeName(profile.name),profile.dateOfBirth,profile.parentMobile].join('|')).digest('hex');
export const tokenHash=token=>createHash('sha256').update(token).digest('hex');
export function validToken(token){return typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token);}
export function settingsInput(body){
  const strings={title:180,schoolName:180,introduction:10000,objectives:10000,eligibility:10000,pattern:10000,instructions:10000,contactPhone:20,contactEmail:254,contactAddress:1000,additionalDocumentLabel:180};
  strings.examinationCentre=1000;
  const dates=['registrationOpensAt','registrationClosesAt','examDate','reportingTime'],booleans=['registrationOpen','requireAdditionalDocument','paymentHold'];
  const allowed=[...Object.keys(strings),...dates,...booleans,'classes','syllabus','importantDates','feePaise'];
  if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!allowed.includes(k)))throw fail(400,'INVALID_SETTINGS','Invalid exam settings');
  const out={};for(const[key,value]of Object.entries(body)){
    if(key==='feePaise'){if(!validTalentFee(value))throw fail(400,'INVALID_SETTINGS','Registration fee must be an integer amount from 100 to 10000000 paise (INR 1 to 100000)');out[key]=value;}
    else if(key in strings){if(typeof value!=='string'||value.length>strings[key]||(['title','schoolName'].includes(key)&&!value.trim()))throw fail(400,'INVALID_SETTINGS','Invalid '+key);out[key]=value.trim();}
    else if(dates.includes(key)){if(value!==null&&(typeof value!=='string'||!Number.isFinite(new Date(value).getTime())))throw fail(400,'INVALID_SETTINGS','Invalid date');out[key]=value?new Date(value):null;}
    else if(booleans.includes(key)){if(typeof value!=='boolean')throw fail(400,'INVALID_SETTINGS','Invalid option');out[key]=value;}
    else if(key==='classes'){if(!Array.isArray(value)||!value.length||new Set(value).size!==value.length||value.some(c=>!TALENT_CLASSES.includes(c)))throw fail(400,'INVALID_SETTINGS','Select eligible classes');out[key]=value;}
    else {const fields=key==='syllabus'?['className','topics']:['label','value'];if(!Array.isArray(value)||value.length>50||value.some(row=>!row||Array.isArray(row)||Object.keys(row).some(k=>!fields.includes(k))||fields.some(k=>typeof row[k]!=='string'||!row[k].trim()||row[k].length>5000)))throw fail(400,'INVALID_SETTINGS','Invalid '+key);out[key]=value;}
  }
  if(out.contactEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contactEmail))throw fail(400,'INVALID_SETTINGS','Invalid contact email');
  return out;
}
