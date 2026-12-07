import { Router } from 'express';
import mongoose from 'mongoose';
import * as Models from '../models/Institute.js';
import { AuditLog, Enquiry } from '../models/Content.js';
import { requireAuth, requireOrigin, requireCsrf, fail } from '../middleware/auth.js';
import { serverFilter } from '../utils/serverFilter.js';
const text = (label, required = false, max = 180) => ({ label, type: 'text', required, max });
const choices = (label, values) => ({ label, type: 'select', values });
const ref = (label, resource, required = false) => ({ label, type: 'reference', resource, required });
const number = (label, min = 0, max = 100000000, required = false) => ({ label, type: 'number', min, max, required });
const active = { label: 'Active', type: 'boolean' };
export const resources = {
  students: { title: 'Students', model: Models.Student, fields: { name: text('Student name', true), email: text('Email', false, 254), mobile: text('Mobile', false, 20), courseId: ref('Course', 'courses'), batchId: ref('Batch', 'batches'), status: choices('Status', ['active','inactive']) } },
  teachers: { title: 'Teachers', model: Models.Teacher, fields: { name: text('Teacher name', true), qualification: text('Qualification', false, 500), active } },
  batches: { title: 'Batches', model: Models.Batch, fields: { name: text('Batch name', true), courseId: ref('Course','courses'), capacity: number('Capacity',1), status: choices('Status',['active','completed','inactive']) } },
  admissions: { title: 'Admissions', model: Models.Admission, fields: { studentId: ref('Student','students',true), courseId: ref('Course','courses',true), status: choices('Status',['pending','approved','rejected']) } },
  exams: { title: 'Entrance Exams', model: Models.Exam, fields: { name: text('Exam name',true), date: { label:'Exam date and time',type:'date',required:true }, duration:number('Duration (minutes)',1), status:choices('Status',['draft','upcoming','registration_open','registration_closed','ongoing','completed','results_published']) } },
  registrations: { title: 'Exam Registrations', model: Models.ExamRegistration, fields: { studentId:ref('Student','students',true),examId:ref('Exam','exams',true),status:choices('Status',['registered','cancelled']) } },
  attempts: { title: 'Exam Attempts & Marks', model: Models.ExamAttempt, fields: {studentId:ref('Student','students',true),examId:ref('Exam','exams',true),status:choices('Status',['in_progress','submitted','evaluated']),percentage:number('Percentage',0,100)} },
  payments: { title: 'Payments', model: Models.Payment, fields: { studentId:ref('Student','students',true),amountPaise:{...number('Amount (INR)',1,Number.MAX_SAFE_INTEGER,true),scale:100},method:choices('Method',['cash','upi','bank']),status:choices('Status',['pending','approved','rejected']) } },
  notifications: { title:'Announcements & Notifications',model:Models.Notification,fields:{title:text('Title',true),message:{...text('Message',true,2000),type:'textarea'},audience:choices('Audience',['staff','students','all']),published:{label:'Published (all = public website)',type:'boolean'}} },
  enquiries: { title:'Callback requests & website enquiries',model:Enquiry,fields:{name:text('Name',true),mobile:text('Mobile',true,20),email:text('Email',false,254),message:{...text('Message',true,2000),type:'textarea'},status:choices('Status',['new','contacted','closed'])} },
};
export function canReadReference(role,resource){const modules=moduleAccess[role]||[];return modules.some(key=>key===resource||Object.values(resources[key].fields).some(field=>field.type==='reference'&&field.resource===resource));}
const referenceModels = { ...Object.fromEntries(Object.entries(resources).map(([key, r]) => [key,r.model])), courses:Models.Course };
const instituteScope=resource=>resource==='students'?{source:{$ne:'talent'}}:resource==='payments'?{kind:{$ne:'talent'}}:{};
const moduleAccess = {
  super_admin: Object.keys(resources), admin: Object.keys(resources),
  examination_manager:['exams','registrations','attempts'],
  admission_manager:['students','batches','admissions','enquiries'],
};
export async function managementInput(resource, body) {
  const fields = resources[resource]?.fields;
  if (!fields || !body || Array.isArray(body) || typeof body !== 'object' || !Object.keys(body).length || Object.keys(body).some(k => !Object.hasOwn(fields,k))) throw fail(400,'INVALID_RECORD','Invalid record');
  const output = {};
  for (const [key, value] of Object.entries(body)) {
    const f = fields[key];
    if (value === '' && !f.required && ['reference','number','date'].includes(f.type)) { output[key] = null; continue; }
    if (f.type === 'reference') {
      if (!mongoose.isObjectIdOrHexString(value) || !await referenceModels[f.resource].exists(serverFilter({_id:value,...instituteScope(f.resource)}))) throw fail(400,'INVALID_REFERENCE',`Select an existing ${f.label}`);
    } else if (f.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < f.min || value > f.max || (key === 'amountPaise' && !Number.isSafeInteger(value))) throw fail(400,'INVALID_NUMBER','Invalid '+f.label);
    } else if (f.type === 'boolean') {
      if (typeof value !== 'boolean') throw fail(400,'INVALID_OPTION','Invalid '+f.label);
    } else if (f.type === 'select') {
      if (!f.values.includes(value)) throw fail(400,'INVALID_OPTION','Invalid '+f.label);
    } else if (f.type === 'date') {
      if (typeof value !== 'string' || !Number.isFinite(new Date(value).getTime())) throw fail(400,'INVALID_DATE','Invalid date');
    } else {
      if (typeof value !== 'string' || value.length > f.max || (f.required && !value.trim())) throw fail(400,'INVALID_TEXT','Invalid '+f.label);
      if (key === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw fail(400,'INVALID_EMAIL','Invalid email');
    }
    output[key] = typeof value === 'string' ? value.trim() : value;
  }
  return output;
}
export function managementRoutes(config) {
  const router = Router(); router.use(requireAuth(config));
  router.get('/schema', (req,res) => res.json({data:{resources:Object.entries(resources).filter(([key]) => moduleAccess[req.auth.user.role]?.includes(key)).map(([key,r])=>({key,title:r.title,fields:r.fields}))}}));
  router.get('/audit', async (req,res) => {
    if(req.auth.user.role !== 'super_admin') throw fail(403,'FORBIDDEN','Super Admin access required');
    res.json({data:{items:await AuditLog.find().sort({createdAt:-1}).limit(100).populate('actor','name email').lean()}});
  });
  router.get('/options/:resource', async (req,res) => {
    const Model = referenceModels[req.params.resource];
    if(!Object.hasOwn(referenceModels,req.params.resource)) throw fail(404,'NOT_FOUND','Resource not found');
    // Only expose student identity options to staff who can manage student-linked records.
    if (!canReadReference(req.auth.user.role,req.params.resource)) throw fail(403,'FORBIDDEN','Permission denied');
    const items = await Model.find(serverFilter(instituteScope(req.params.resource))).select('name title').sort({name:1}).limit(1000).lean();
    res.json({data:{items}});
  });
  router.use('/:resource', (req,_res,next) => {
    if(!Object.hasOwn(resources,req.params.resource)) return next(fail(404,'NOT_FOUND','Resource not found'));
    if(!moduleAccess[req.auth.user.role]?.includes(req.params.resource)) return next(fail(403,'FORBIDDEN','Permission denied'));
    req.resourceKey = req.params.resource; req.resource = resources[req.params.resource]; next();
  });
  router.get('/:resource', async(req,res) => {
    const page = Number(req.query.page || 1), pageSize = 20;
    if(!Number.isSafeInteger(page)||page<1||page>100000) throw fail(400,'INVALID_PAGINATION','Invalid page');
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0,100) : '';
    const stringFields = Object.entries(req.resource.fields).filter(([,f])=>['text','textarea'].includes(f.type)).map(([k])=>k);
    const filter = q && stringFields.length ? {$or:stringFields.map(k=>({[k]:{$regex:q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}))} : {};
    const Model = req.resource.model;
    if(req.resourceKey==='enquiries'&&req.query.status!==undefined){
      if(typeof req.query.status!=='string'||!['new','contacted','closed'].includes(req.query.status))throw fail(400,'INVALID_STATUS','Choose a valid enquiry status');
      filter.status=req.query.status;
    }
    Object.assign(filter,instituteScope(req.resourceKey));
    const [items,total] = await Promise.all([Model.find(serverFilter(filter)).sort({createdAt:-1,_id:-1}).skip((page-1)*pageSize).limit(pageSize).lean(),Model.countDocuments(serverFilter(filter))]);
    res.json({data:{items,total,page,pageSize}});
  });
  router.use(requireOrigin(config.origins),requireCsrf);
  router.post('/:resource', async(req,res) => {
    const input = await managementInput(req.resourceKey,req.body);
    if(req.resourceKey === 'payments' && input.status === 'approved') throw fail(400,'VERIFY_SEPARATELY','Save payment as pending, then verify it');
    const item = await req.resource.model.create(input);
    await AuditLog.create({actor:req.auth.user._id,action:'create',resource:req.resourceKey,recordId:item.id});
    res.status(201).json({data:{item}});
  });
  router.patch('/:resource/:id',async(req,res) => {
    if(!mongoose.isObjectIdOrHexString(req.params.id)) throw fail(400,'INVALID_ID','Invalid identifier');
    const input = await managementInput(req.resourceKey,req.body);
    let filter = {_id:req.params.id,...instituteScope(req.resourceKey)};
    if(req.resourceKey === 'payments') {
      filter.status = 'pending';
      if(input.status === 'approved') {
        if(Object.keys(input).some(k=>k!=='status')) throw fail(400,'VERIFY_SEPARATELY','Verify the saved amount separately');
        input.verifiedAt=new Date();input.verifiedBy=req.auth.user._id;
      }
    }
    const item=await req.resource.model.findOneAndUpdate(serverFilter(filter),{$set:input},{returnDocument:'after',runValidators:true});
    if(!item) throw fail(409,'RECORD_CHANGED','Record missing or already finalized. Refresh the list');
    await AuditLog.create({actor:req.auth.user._id,action:input.verifiedAt?'verify-payment':'update',resource:req.resourceKey,recordId:item.id});
    res.json({data:{item}});
  });
  router.delete('/:resource/:id',async(req,res) => {
    if(!mongoose.isObjectIdOrHexString(req.params.id)) throw fail(400,'INVALID_ID','Invalid identifier');
    if(req.resourceKey==='payments') throw fail(403,'LEDGER_IMMUTABLE','Payment records are retained for the audit trail');
    const modelName=req.resource.model.modelName;
    for(const Model of Object.values(referenceModels)) for(const [field,p] of Object.entries(Model.schema.paths)) if(p.options.ref===modelName && await Model.exists({[field]:req.params.id})) throw fail(409,'RECORD_REFERENCED','This record is used by another record. Update its status instead');
    const item=await req.resource.model.findOneAndDelete(serverFilter({_id:req.params.id,...instituteScope(req.resourceKey)}));
    if(!item) throw fail(404,'NOT_FOUND','Record not found');
    await AuditLog.create({actor:req.auth.user._id,action:'delete',resource:req.resourceKey,recordId:item.id});
    res.status(204).end();
  });
  return router;
}
