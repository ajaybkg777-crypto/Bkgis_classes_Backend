import { registrationFee } from '../config/talentFee.js';
import { randomUUID } from 'node:crypto';
import { TalentDelivery,TalentRegistration } from '../models/TalentExam.js';
import { serverFilter } from '../utils/serverFilter.js';
import { readStudentPassword,createPasswordSetup } from './talentCredentials.js';
import { emailReady,sendTalentEmail } from './talentEmail.js';
export async function enqueueTalentConfirmation(registration,{resend=false}={}){
  if(registration.registrationStatus!=='REGISTRATION_CONFIRMED')return;
  for(const channel of ['email','sms']){
    const key=resend?registration.id+':resend:'+randomUUID()+':'+channel:registration.id+':confirmation:'+channel;
    await TalentDelivery.updateOne({key},{$setOnInsert:{registrationId:registration._id,channel,status:'pending'}},{upsert:true});
  }
}
export async function deliverTalentNotifications(config,fetcher=fetch,emailSender=sendTalentEmail){
  // A crash after submitting a request has an unknown outcome; do not blindly resend SMS.
  await TalentDelivery.updateMany(serverFilter({status:'sending',leaseUntil:{$lt:new Date()}}),{$set:{status:'unknown',lastErrorCode:'PROVIDER_OUTCOME_UNKNOWN'}});
  for(let n=0;n<20;n++){
    const row=await TalentDelivery.findOneAndUpdate({status:'pending'},{$set:{status:'sending',leaseUntil:new Date(Date.now()+120000)},$inc:{attempts:1}},{sort:{createdAt:1},returnDocument:'after'});
    if(!row)break;
    const reg=await TalentRegistration.findById(row.registrationId).select('+credentialCiphertext +passwordSetupCiphertext +passwordSetupExpiresAt').populate('currentPaymentId');
    if(!reg||(row.purpose!=='credentials'&&reg.registrationStatus!=='REGISTRATION_CONFIRMED')){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'REGISTRATION_NOT_CONFIRMED'}});continue;}
    const configured=row.channel==='email'?emailReady(config):config.twilioSid&&config.twilioToken&&config.twilioFrom;
    if(!configured){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'not_configured',lastErrorCode:'PROVIDER_NOT_CONFIGURED'}});continue;}
    try{
      let actionUrl;
      let subject='BKG Talent Search registration confirmed: '+reg.registrationId;
      let message=`BKG Talent Search Examination: Registration ${reg.registrationId} for ${reg.profile.name}, Class ${reg.profile.className}, is confirmed. Payment INR ${(registrationFee(reg)/100).toFixed(2)}. Transaction: ${reg.currentPaymentId?.gatewayPaymentId||''}. The examination will be conducted offline. Retain your Registration ID and follow the examination instructions.`;
      if(row.purpose==='credentials'){
        subject='BKG Talent Search student login: '+reg.registrationId;
        if(config.emailLoginMode==='setup'){
          let token;
          if(reg.passwordSetupCiphertext&&reg.passwordSetupExpiresAt>new Date())token=readStudentPassword(reg.passwordSetupCiphertext,config);
          else{const setup=createPasswordSetup(config),{token:issued,...fields}=setup;token=issued;await TalentRegistration.updateOne({_id:reg._id},{$set:fields});}
          actionUrl=(config.publicSiteUrl||'').replace(/\/$/,'')+'/talent-search/password-setup#registrationId='+reg.registrationId+'&token='+token;
          message=`BKG Talent Search Examination\nStudent: ${reg.profile.name}\nRegistration number: ${reg.registrationId}\nSet your password: ${(config.publicSiteUrl||'').replace(/\/$/,'')}/talent-search/password-setup#registrationId=${reg.registrationId}&token=${token}\nThis private link expires in 24 hours and can be used once. Your submission is saved; this email does not confirm payment. Current payment status: ${reg.paymentStatus}. After payment is verified and the school publishes your admit card, sign in on the website to download it. Keep this link private.`;
        }else{
        const password=readStudentPassword(reg.credentialCiphertext,config);
        if(!password){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'CREDENTIALS_UNAVAILABLE'}});continue;}
        subject='BKG Talent Search student login: '+reg.registrationId;
        message=`BKG Talent Search Examination\nStudent: ${reg.profile.name}\nRegistration number: ${reg.registrationId}\nPassword: ${password}\nStudent login: ${(config.publicSiteUrl||'').replace(/\/$/,'')}/talent-search/login\nYour details have been saved. This login email does not confirm payment. The registration fee is INR ${(registrationFee(reg)/100).toFixed(2)}; your current payment status is ${reg.paymentStatus}. Download your admit card from the student portal after the school publishes it and your registration is confirmed. Keep your password private.`;
        }
      }
      let response;
      if(row.channel==='email'){
        const result=await emailSender(config,{to:reg.profile.email,subject,text:message,actionUrl,idempotencyKey:config.emailLoginMode==='setup'?row.id+'-'+row.attempts:row.id},{fetcher});
        await TalentDelivery.updateOne({_id:row._id},{$set:{status:'provider_accepted',providerId:result.providerId,acceptedAt:new Date()},$unset:{lastErrorCode:1}});
        if(row.purpose==='credentials')await TalentRegistration.updateOne({_id:reg._id},{$unset:{credentialCiphertext:1,passwordSetupCiphertext:1}});
        continue;
      }
      else response=await fetcher('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(config.twilioSid)+'/Messages.json',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(config.twilioSid+':'+config.twilioToken).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({To:'+91'+reg.profile.parentMobile,From:config.twilioFrom,Body:message}).toString(),signal:AbortSignal.timeout(15000)});
      if(!response.ok){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'PROVIDER_REJECTED_REQUEST'}});continue;}
      const result=await response.json(),providerId=row.channel==='email'?result.id:result.sid;
      if(typeof providerId!=='string'||!providerId)throw new Error('Missing provider confirmation');
      await TalentDelivery.updateOne({_id:row._id},{$set:{status:'provider_accepted',providerId,acceptedAt:new Date()},$unset:{lastErrorCode:1}});
      if(row.purpose==='credentials')await TalentRegistration.updateOne({_id:reg._id},{$unset:{credentialCiphertext:1,passwordSetupCiphertext:1}});
    }catch(error){const rejected=['EAUTH','SMTP_REJECTED','PROVIDER_REJECTED'].includes(error.code)||(Number.isInteger(error.responseCode)&&error.responseCode>=400&&error.responseCode<=599);await TalentDelivery.updateOne({_id:row._id},{$set:{status:rejected?'failed':'unknown',lastErrorCode:rejected?'PROVIDER_REJECTED_REQUEST':'PROVIDER_OUTCOME_UNKNOWN'}});}
  }
}
