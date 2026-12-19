import { Router } from 'express';
import mongoose from 'mongoose';
import { ExaminationCentre,AdmitCard,ExamAttendance } from '../models/OfflineExam.js';
import { TalentRegistration,TalentSettings,TALENT_RECORD_CLASSES,TALENT_SUBJECTS } from '../models/TalentExam.js';
import { AuditLog } from '../models/Content.js';
import { fail,requireCsrf,requireOrigin } from '../middleware/auth.js';
import { serverFilter } from '../utils/serverFilter.js';
import { isConfirmed,istDate,offlinePdf } from '../services/offlineExam.js';

function bodyOnly(body,keys){if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!keys.includes(k)))throw fail(400,'INVALID_INPUT','Invalid examination details');}
const objectId=value=>typeof value==='string'&&/^[a-f0-9]{24}$/i.test(value);
async function mutate(req,action,recordId,operation){
  const session=await mongoose.startSession();let result;
  try{await session.withTransaction(async()=>{result=await operation(session);await AuditLog.create([{actor:req.auth.user._id,action,resource:'offline-examination',recordId,details:{changedFields:Object.keys(req.body||{})}}],{session});});}
  finally{await session.endSession();}return result;
}
async function confirmed(id,session){const reg=await TalentRegistration.findOne({registrationId:id}).session(session||null);if(!reg||!isConfirmed(reg))throw fail(409,'NOT_CONFIRMED','Only confirmed, paid students can be managed for the offline examination');return reg;}
async function offlineRows(query,maximum=2000){
  const filter={registrationStatus:'REGISTRATION_CONFIRMED',paymentStatus:'PAYMENT_SUCCESS'};
  if(query.className){if(!TALENT_RECORD_CLASSES.includes(query.className))throw fail(400,'INVALID_CLASS','Select a valid class');filter['profile.className']=query.className;}
  if(query.subject){if(typeof query.subject!=='string'||!TALENT_SUBJECTS.includes(query.subject))throw fail(400,'INVALID_SUBJECT','Select Biology, Mathematics or Commerce');filter['profile.subject']=query.subject;}
  if(query.centre&&!objectId(query.centre))throw fail(400,'INVALID_CENTRE','Select a valid centre');
  let cards=[];if(query.centre){cards=await AdmitCard.find({centre:query.centre}).select('registration').lean();filter._id={$in:cards.map(c=>c.registration)};}
  const regs=await TalentRegistration.find(serverFilter(filter)).sort({'profile.className':1,'profile.name':1}).limit(maximum+1).lean();
  if(regs.length>maximum)throw fail(413,'TOO_MANY_RECORDS','Narrow the class or centre filter');
  const ids=regs.map(r=>r._id);const [assigned,attendance]=await Promise.all([AdmitCard.find(serverFilter({registration:{$in:ids}})).populate('centre').lean(),ExamAttendance.find(serverFilter({registration:{$in:ids}})).lean()]);
  const byCard=new Map(assigned.map(c=>[String(c.registration),c])),byAttendance=new Map(attendance.map(a=>[String(a.registration),a]));
  return regs.map(reg=>({...byCard.get(String(reg._id)),registration:{_id:reg._id,registrationId:reg.registrationId,profile:{name:reg.profile.name,fatherName:reg.profile.fatherName,className:reg.profile.className,subject:reg.profile.subject||'',schoolName:reg.profile.schoolName}},attendance:byAttendance.get(String(reg._id))||{status:'NOT_MARKED',version:0},version:byCard.get(String(reg._id))?.version||0}));
}
export function offlineExamRoutes(config){
  const router=Router();
  router.get('/centres',async(_req,res)=>res.json({data:{items:await ExaminationCentre.find().sort({name:1}).lean()}}));
  router.get('/students',async(req,res)=>res.json({data:{items:await offlineRows(req.query)}}));
  router.get('/admit-template',async(_req,res)=>{
    const settings=await TalentSettings.findOne({key:'talent-search'}).lean();
    const row={registration:{registrationId:'SAMPLE-NOT-VALID',profile:{name:'Sample student',fatherName:'Sample father',className:'11',subject:'Mathematics',schoolName:'Sample school'}},rollNumber:'SAMPLE-001',centre:{name:'Sample examination centre',address:'Centre address will appear here'}};
    const pdf=await offlinePdf('Admit card',[row],settings);
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="BKG-Admit-Card-Sample.pdf"','Cache-Control':'private, no-store'}).send(pdf);
  });
  router.get('/admit-cards',async(req,res)=>{
    const rows=await offlineRows(req.query),assigned=rows.filter(row=>row.rollNumber&&row.centre?.active);
    if(!assigned.length)throw fail(409,'NOT_ASSIGNED','Generate admit cards for these students first');
    if(assigned.length!==rows.length)throw fail(409,'INCOMPLETE_ASSIGNMENTS','Some students lack an active centre or roll number. Complete assignments before downloading this batch');
    const settings=await TalentSettings.findOne({key:'talent-search'}).lean();
    const pdf=await offlinePdf('Admit card',assigned,settings);
    await AuditLog.create({actor:req.auth.user._id,action:'admit-cards-bulk-download',resource:'offline-examination',details:{count:assigned.length}});
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="BKG-All-Admit-Cards.pdf"','Cache-Control':'private, no-store'}).send(pdf);
  });
  router.get('/print',async(req,res)=>{
    if(!['attendance','centres'].includes(req.query.kind))throw fail(400,'INVALID_REPORT','Select attendance or centre list');
    const rows=await offlineRows(req.query),settings=await TalentSettings.findOne({key:'talent-search'}).lean();
    const buffer=await offlinePdf(req.query.kind==='attendance'?'Attendance sheet':'Centre student list',rows,settings);
    await AuditLog.create({actor:req.auth.user._id,action:'offline-pdf-export',resource:'offline-examination',details:{kind:req.query.kind,count:rows.length}});
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="BKG-Offline-Exam.pdf"','Cache-Control':'private, no-store'}).send(buffer);
  });
  router.get('/students/:id/admit-card',async(req,res)=>{
    const reg=await confirmed(req.params.id);const card=await AdmitCard.findOne({registration:reg._id}).populate('centre').lean();if(!card)throw fail(404,'NOT_ASSIGNED','Assign a centre and roll number first');
    const settings=await TalentSettings.findOne({key:'talent-search'}).lean();const pdf=await offlinePdf('Admit card',[{...card,registration:reg}],settings);
    await AuditLog.create({actor:req.auth.user._id,action:'admit-card-preview',resource:'offline-examination',recordId:reg.registrationId});
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="BKG-Admit-Card.pdf"','Cache-Control':'private, no-store'}).send(pdf);
  });
  router.use(requireOrigin(config.origins),requireCsrf);
  router.post('/generate-admit-cards',async(req,res)=>{
    bodyOnly(req.body,['centre','className','subject','publish']);
    if(!objectId(req.body.centre)||typeof req.body.publish!=='boolean')throw fail(400,'INVALID_ASSIGNMENT','Choose a centre and release setting');
    const result=await mutate(req,'admit-cards-bulk-generation',undefined,async session=>{
      const centre=await ExaminationCentre.findOne({_id:req.body.centre,active:true}).session(session);
      if(!centre)throw fail(400,'INVALID_CENTRE','Choose an active centre');
      const settings=await TalentSettings.findOne({key:'talent-search'}).session(session);
      if(req.body.publish&&(!settings?.examDate||!settings.reportingTime||settings.reportingTime>settings.examDate||!settings.instructions?.trim()))throw fail(409,'SCHEDULE_INCOMPLETE','Set examination date, reporting time and instructions before releasing admit cards');
      const filter={registrationStatus:'REGISTRATION_CONFIRMED',paymentStatus:'PAYMENT_SUCCESS'};
      if(req.body.className){if(!TALENT_RECORD_CLASSES.includes(req.body.className))throw fail(400,'INVALID_CLASS','Choose a valid class');filter['profile.className']=req.body.className;}
      if(req.body.subject){if(!TALENT_SUBJECTS.includes(req.body.subject))throw fail(400,'INVALID_SUBJECT','Choose Biology, Mathematics or Commerce');filter['profile.subject']=req.body.subject;}
      const regs=await TalentRegistration.find(filter).sort({registrationSequence:1,createdAt:1}).session(session);
      let created=0,released=0,preserved=0;
      for(const reg of regs){
        const existing=await AdmitCard.findOne({registration:reg._id}).session(session);
        if(existing){preserved++;if(req.body.publish&&!existing.published){if(!await ExaminationCentre.exists({_id:existing.centre,active:true}).session(session))throw fail(409,'INVALID_CENTRE','An existing assignment has an inactive centre; correct it before release');existing.published=true;existing.publishedAt=new Date();existing.updatedBy=req.auth.user._id;existing.version++;await existing.save({session});released++;}continue;}
        await AdmitCard.create([{registration:reg._id,centre:centre._id,rollNumber:reg.registrationId,published:req.body.publish,publishedAt:req.body.publish?new Date():undefined,updatedBy:req.auth.user._id}],{session});created++;if(req.body.publish)released++;
      }
      return {matched:regs.length,created,released,preserved};
    });res.json({data:result});
  });
  router.post('/centres',async(req,res)=>{
    bodyOnly(req.body,['name','address']);const {name,address}=req.body;
    if(typeof name!=='string'||!name.trim()||name.length>180||typeof address!=='string'||!address.trim()||address.length>1000)throw fail(400,'INVALID_CENTRE','Enter the centre name and complete address');
    const centre=await mutate(req,'exam-centre-create',undefined,async session=>(await ExaminationCentre.create([{name:name.trim(),address:address.trim()}],{session}))[0]);res.status(201).json({data:{centre}});
  });
  router.put('/students/:id/assignment',async(req,res)=>{
    bodyOnly(req.body,['centre','rollNumber','published','version']);const {centre,rollNumber,published,version}=req.body;
    if(!objectId(centre)||typeof rollNumber!=='string'||!/^[A-Z0-9][A-Z0-9/-]{0,39}$/.test(rollNumber)||typeof published!=='boolean'||!Number.isSafeInteger(version)||version<0)throw fail(400,'INVALID_ASSIGNMENT','Enter a centre, unique uppercase roll number and current version');
    const card=await mutate(req,'exam-assignment-update',req.params.id,async session=>{
      const reg=await confirmed(req.params.id,session),location=await ExaminationCentre.findOne({_id:centre,active:true}).session(session);if(!location)throw fail(400,'INVALID_CENTRE','Centre is unavailable');
      const settings=await TalentSettings.findOne({key:'talent-search'}).session(session);
      if(published&&(!settings.examDate||!settings.reportingTime||settings.reportingTime>settings.examDate||!settings.instructions.trim()))throw fail(409,'SCHEDULE_INCOMPLETE','Set examination date, reporting time and instructions before publishing admit cards');
      const existing=await AdmitCard.findOne({registration:reg._id}).session(session);
      if((existing?.version||0)!==version)throw fail(409,'RECORD_CHANGED','Assignment changed. Refresh before saving');
      if(existing){Object.assign(existing,{centre,rollNumber,published,publishedAt:published?existing.publishedAt||new Date():null,updatedBy:req.auth.user._id,version:version+1});return existing.save({session});}
      return(await AdmitCard.create([{registration:reg._id,centre,rollNumber,published,publishedAt:published?new Date():null,updatedBy:req.auth.user._id}],{session}))[0];
    });res.json({data:{card}});
  });
  router.put('/students/:id/attendance',async(req,res)=>{
    bodyOnly(req.body,['status','result','version']);const {status,result,version}=req.body;
    if(!Number.isSafeInteger(version)||version<0||(status!==undefined&&!['PRESENT','ABSENT','NOT_MARKED'].includes(status))||(status===undefined&&result===undefined))throw fail(400,'INVALID_ATTENDANCE','Enter attendance or result and current version');
    if(result!==undefined){bodyOnly(result,['marks','maximumMarks','remarks']);if(!Number.isFinite(result.marks)||!Number.isFinite(result.maximumMarks)||result.maximumMarks<1||result.marks<0||result.marks>result.maximumMarks||typeof result.remarks!=='string'||result.remarks.length>2000)throw fail(400,'INVALID_RESULT','Marks must be between zero and maximum marks');}
    const attendance=await mutate(req,'exam-attendance-result-update',req.params.id,async session=>{
      const reg=await confirmed(req.params.id,session),settings=await TalentSettings.findOne({key:'talent-search'}).session(session);
      if(!await AdmitCard.exists({registration:reg._id}).session(session))throw fail(409,'NOT_ASSIGNED','Assign the student to a centre first');
      if(!settings.examDate||(status!==undefined&&istDate(settings.examDate)!==istDate(new Date()))||(result!==undefined&&new Date()<settings.examDate))throw fail(409,'EXAM_NOT_STARTED','Attendance can be marked on the exam date; results can be recorded after the exam starts');
      const current=await ExamAttendance.findOne({registration:reg._id}).session(session);if((current?.version||0)!==version)throw fail(409,'RECORD_CHANGED','Attendance changed. Refresh before saving');
      const values={...(status!==undefined?{status,markedAt:new Date(),markedBy:req.auth.user._id}:{}),...(result!==undefined?{result}:{})};
      if(current){Object.assign(current,values,{version:version+1});return current.save({session});}
      return(await ExamAttendance.create([{registration:reg._id,...values}],{session}))[0];
    });res.json({data:{attendance}});
  });
  return router;
}
