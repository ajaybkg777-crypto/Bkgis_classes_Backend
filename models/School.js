import mongoose from 'mongoose';
const {Schema}=mongoose;
const schoolSchema=new Schema({
  name:{type:String,required:true,maxlength:250},branch:{type:String,required:true,maxlength:350},
  keys:{type:[String],required:true},identity:{type:String,required:true,unique:true},
  branchLabel:{type:String,maxlength:350},verificationSource:{type:String,maxlength:1000},
  verified:{type:Boolean,default:false},mergedInto:{type:Schema.Types.ObjectId,ref:'School',default:null},revision:{type:Number,default:1},
},{timestamps:true,strict:'throw',collection:'schools'});
// Alias uniqueness is scoped to an active branch; historical merge sources remain resolvable.
schoolSchema.index({branch:1,keys:1},{unique:true,partialFilterExpression:{mergedInto:null}});
schoolSchema.index({mergedInto:1,name:1});
schoolSchema.index({mergedInto:1,verified:1,name:1});
export const School=mongoose.model('School',schoolSchema);
const changeSchema=new Schema({
  actor:Schema.Types.ObjectId,kind:{type:String,enum:['merge','edit']},before:[Schema.Types.Mixed],after:[Schema.Types.Mixed],
  undoneAt:Date,
},{timestamps:true,collection:'school_changes'});
changeSchema.index({createdAt:-1});
export const SchoolChange=mongoose.model('SchoolChange',changeSchema);
