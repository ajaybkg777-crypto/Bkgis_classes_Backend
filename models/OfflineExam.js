import mongoose from 'mongoose';
const {Schema}=mongoose, oid=Schema.Types.ObjectId;
const options={timestamps:true,strict:'throw'};
export const ExaminationCentre=mongoose.model('ExaminationCentre',new Schema({
  name:{type:String,required:true,trim:true,maxlength:180},address:{type:String,required:true,trim:true,maxlength:1000},
  active:{type:Boolean,default:true},
},{...options,collection:'examination_centres'}));
export const AdmitCard=mongoose.model('AdmitCard',new Schema({
  registration:{type:oid,ref:'TalentRegistration',required:true,unique:true},
  centre:{type:oid,ref:'ExaminationCentre',required:true},
  rollNumber:{type:String,required:true,unique:true,maxlength:40},
  published:{type:Boolean,default:false},publishedAt:Date,
  updatedBy:{type:oid,ref:'AdminUser',required:true},version:{type:Number,default:1},
},{...options,collection:'admit_cards'}));
export const ExamAttendance=mongoose.model('ExamAttendance',new Schema({
  registration:{type:oid,ref:'TalentRegistration',required:true,unique:true},
  status:{type:String,enum:['NOT_MARKED','PRESENT','ABSENT'],default:'NOT_MARKED'},
  markedAt:Date,markedBy:{type:oid,ref:'AdminUser'},
  result:{marks:{type:Number,min:0},maximumMarks:{type:Number,min:1},remarks:{type:String,maxlength:2000}},
  version:{type:Number,default:1},
},{...options,collection:'attendance'}));
export async function initializeOfflineExam(){
  for(const Model of [ExaminationCentre,AdmitCard,ExamAttendance])await Model.createIndexes();
}
