import { TalentRegistration } from '../models/TalentExam.js';
import { gatewayReady,razorpayGateway } from './talentGateway.js';
import { reconcileTalentRegistration } from './talentPayments.js';
import { serverFilter } from '../utils/serverFilter.js';
export async function reconcileTalentBatch(config){
  if(!gatewayReady(config))return;
  const gateway=razorpayGateway(config),before=new Date(Date.now()-10*60000);
  const rows=await TalentRegistration.find(serverFilter({orderId:{$exists:true},$or:[{lastReconciledAt:null},{lastReconciledAt:{$lt:before}}]})).sort({lastReconciledAt:1}).limit(10);
  for(const row of rows){try{await reconcileTalentRegistration(row,gateway);}catch{console.error('Talent order reconciliation deferred; record retained');}finally{await TalentRegistration.updateOne({_id:row._id},{$set:{lastReconciledAt:new Date()}});}}
}
