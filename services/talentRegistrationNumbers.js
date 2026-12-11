import {TalentRegistration,TalentRegistrationCounter} from '../models/TalentExam.js';
import {serialRegistrationId} from './talentIdentifiers.js';
import {serverFilter} from '../utils/serverFilter.js';
import {fail} from '../middleware/auth.js';
const key='talent-search';
export async function initializeRegistrationNumbers(){
  const [last,count]=await Promise.all([
    TalentRegistration.findOne(serverFilter({registrationSequence:{$exists:true}})).sort({registrationSequence:-1}).select('registrationSequence').lean(),
    TalentRegistration.countDocuments(serverFilter({confirmedAt:{$exists:true}})),
  ]);
  // Existing IDs remain immutable; reserve their count before issuing the new series.
  const floor=Math.max(count,Number.isSafeInteger(last?.registrationSequence)?last.registrationSequence:0);
  await TalentRegistrationCounter.updateOne({_id:key},{$max:{value:floor}},{upsert:true,runValidators:true,setDefaultsOnInsert:false});
}
export async function reserveRegistrationNumber(session){
  if(!session?.inTransaction())throw new Error('Registration numbers require the registration transaction');
  const counter=await TalentRegistrationCounter.findOneAndUpdate({_id:key},{$inc:{value:1}},{session,returnDocument:'after',runValidators:true});
  if(!counter)throw fail(503,'REGISTRATION_RETRY','Registration numbering is starting. Please try again shortly');
  let registrationId;try{registrationId=serialRegistrationId(counter.value);}catch{throw fail(503,'REGISTRATION_RETRY','Registration number could not be allocated. Please contact BKG CLASSES');}
  return {registrationId,registrationSequence:counter.value};
}
