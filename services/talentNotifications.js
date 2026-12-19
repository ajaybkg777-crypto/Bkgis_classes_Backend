import { registrationFee } from '../config/talentFee.js';
import { randomUUID } from 'node:crypto';
import { TalentDelivery,TalentRegistration } from '../models/TalentExam.js';
import { serverFilter } from '../utils/serverFilter.js';
import { readStudentPassword,createPasswordSetup } from './talentCredentials.js';
import { emailFailureDetails,emailReady,sendTalentEmail } from './talentEmail.js';
import { tokenHash } from './talentValidation.js';
export async function enqueueTalentConfirmation(registration,{resend=false}={}){
  if(registration.registrationStatus!=='REGISTRATION_CONFIRMED')return;
  for(const channel of ['email','sms']){
    const key=resend?registration.id+':resend:'+randomUUID()+':'+channel:registration.id+':confirmation:'+channel;
    await TalentDelivery.updateOne({key},{$setOnInsert:{registrationId:registration._id,channel,status:'pending'}},{upsert:true});
  }
}
export async function deliverTalentNotifications(config,fetcher=fetch,emailSender=sendTalentEmail){
  await TalentRegistration.updateMany(serverFilter({checkoutCredentialsExpiresAt:{$lt:new Date()}}),{$unset:{checkoutCredentialCiphertext:1,checkoutCredentialsExpiresAt:1}});
  await TalentDelivery.updateMany(serverFilter({purpose:'payment_resume',recoveryExpiresAt:{$lt:new Date()}}),{$unset:{recoveryTokenCiphertext:1}});
  // A crash after submitting a request has an unknown outcome; do not blindly resend SMS.
  await TalentDelivery.updateMany(serverFilter({status:'sending',leaseUntil:{$lt:new Date()}}),{$set:{status:'unknown',lastErrorCode:'PROVIDER_OUTCOME_UNKNOWN'}});
  for(let n=0;n<20;n++){
    const row=await TalentDelivery.findOneAndUpdate({status:'pending'},{$set:{status:'sending',leaseUntil:new Date(Date.now()+120000)},$inc:{attempts:1}},{sort:{createdAt:1},returnDocument:'after'}).select('+recoveryTokenCiphertext +recoveryExpiresAt');
    if(!row)break;
    const reg=await TalentRegistration.findById(row.registrationId).select('+credentialCiphertext +passwordSetupCiphertext +passwordSetupExpiresAt +paymentRecoveryHash +paymentRecoveryExpiresAt').populate('currentPaymentId');
    if(!reg||(['confirmation','credentials'].includes(row.purpose)&&(reg.registrationStatus!=='REGISTRATION_CONFIRMED'||reg.paymentStatus!=='PAYMENT_SUCCESS'))){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'REGISTRATION_NOT_CONFIRMED'}});continue;}
    const configured=row.channel==='email'?emailReady(config):config.twilioSid&&config.twilioToken&&config.twilioFrom;
    if(!configured){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'not_configured',lastErrorCode:'PROVIDER_NOT_CONFIGURED'}});continue;}
    try{
      let actionUrl,actionLabel,credentials;
      let subject='BKG Talent Search registration confirmed: '+reg.registrationId;
      let message=`BKG Talent Search Examination: Registration ${reg.registrationId} for ${reg.profile.name}, Class ${reg.profile.className}, is confirmed. Payment INR ${(registrationFee(reg)/100).toFixed(2)}. Transaction: ${reg.currentPaymentId?.gatewayPaymentId||''}. The examination will be conducted offline. Retain your Registration ID and follow the examination instructions.`;
      if(row.purpose==='payment_resume'){
        const token=row.recoveryTokenCiphertext?readStudentPassword(row.recoveryTokenCiphertext,config):null;
        if(!token||!(row.recoveryExpiresAt>new Date())||!(reg.paymentRecoveryExpiresAt>new Date())||reg.paymentRecoveryHash!==tokenHash(token)){
          await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'RECOVERY_LINK_EXPIRED'},$unset:{recoveryTokenCiphertext:1}});continue;
        }
        actionUrl=(config.publicSiteUrl||'').replace(/\/$/,'')+'/talent-search/recover#token='+token;actionLabel='Open saved registration';
        subject='Continue your BKG Talent Search registration';
        message=`Hello ${reg.profile.name},\n\nYour application details are already saved. You do not need to fill the form again. Use this private link to open your saved application and continue payment if it is still due:\n${actionUrl}\n\nThis link expires 15 minutes after it was requested and can be used once. Opening it does not confirm payment or create a new registration. If you have already paid, check the payment status before paying again. Your registration number and password are provided only after successful payment verification.\n\nIf you did not request this email, ignore it. Do not share this private link.\n\nNeed help? Call 9203171375 or email ajaybkg777@gmail.com.\n\nBKG CLASSES`;
      }else if(row.purpose==='credentials'){
        subject='Registration confirmed - your BKG Talent Search login details';
        if(reg.credentialCiphertext){
          const password=readStudentPassword(reg.credentialCiphertext,config),loginUrl=(config.publicSiteUrl||'').replace(/\/$/,'')+'/talent-search/login';
          credentials={studentName:reg.profile.name,registrationId:reg.registrationId,password,fee:'INR '+(registrationFee(reg)/100).toFixed(2),changePasswordUrl:loginUrl+'?next=change-password'};
          actionUrl=loginUrl;actionLabel='Open student portal';
          message=`Hello ${reg.profile.name},\n\nYour BKG Talent Search registration is confirmed. Your payment has been verified.\n\nRegistration number: ${reg.registrationId}\nPassword: ${password}\nStudent login: ${loginUrl}\nChange password: ${credentials.changePasswordUrl}\n\nUse these details to sign in and download your admit card when it is published. You can keep this password or change it in your student portal. After changing it, only your new password will work.\n\nRegistration fee: INR ${(registrationFee(reg)/100).toFixed(2)}. Payment has been verified successfully. Keep this confirmation for your records.\n\nNeed help? Call 9203171375 or email ajaybkg777@gmail.com.\n\nBKG CLASSES`;
        }else{
          let token;
          if(reg.passwordSetupCiphertext&&reg.passwordSetupExpiresAt>new Date())token=readStudentPassword(reg.passwordSetupCiphertext,config);
          else{const setup=createPasswordSetup(config),{token:issued,...fields}=setup;token=issued;await TalentRegistration.updateOne({_id:reg._id},{$set:fields});}
          actionUrl=(config.publicSiteUrl||'').replace(/\/$/,'')+'/talent-search/password-setup#registrationId='+reg.registrationId+'&token='+token;
          actionLabel='Set a new password';subject='Reset your BKG Talent Search password';
          message=`Hello ${reg.profile.name},\n\nRegistration number: ${reg.registrationId}\n\nUse this private link to set a new student password:\n${actionUrl}\n\nThis link expires in 24 hours and can be used once. Your current password stays active until you use the link and save a new password.\n\nNeed help? Call 9203171375 or email ajaybkg777@gmail.com.\n\nBKG CLASSES`;
        }
      }else if(row.purpose==='password_changed'){
        subject='Your BKG Talent Search password was changed';actionUrl=(config.publicSiteUrl||'').replace(/\/$/,'')+'/talent-search/login';actionLabel='Open student portal';
        message=`Hello ${reg.profile.name},\n\nThe password for registration ${reg.registrationId} was changed successfully. Your old password and older login sessions no longer work. Use your new password the next time you sign in.\n\nIf you did not make this change, contact BKG CLASSES immediately at 9203171375 or ajaybkg777@gmail.com.\n\nBKG CLASSES`;
      }
      let response;
      if(row.channel==='email'){
        const result=await emailSender(config,{to:reg.profile.email,subject,text:message,actionUrl,actionLabel,credentials,idempotencyKey:actionUrl?.includes('/password-setup#')?row.id+'-'+row.attempts:row.id},{fetcher});
        await TalentDelivery.updateOne({_id:row._id},{$set:{status:'provider_accepted',providerId:result.providerId,acceptedAt:new Date()},$unset:{lastErrorCode:1,recoveryTokenCiphertext:1}});
        if(row.purpose==='credentials')await TalentRegistration.updateOne({_id:reg._id,credentialVersion:reg.credentialVersion},{$unset:{credentialCiphertext:1,passwordSetupCiphertext:1}});
        continue;
      }
      else response=await fetcher('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(config.twilioSid)+'/Messages.json',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(config.twilioSid+':'+config.twilioToken).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({To:'+91'+reg.profile.parentMobile,From:config.twilioFrom,Body:message}).toString(),signal:AbortSignal.timeout(15000)});
      if(!response.ok){await TalentDelivery.updateOne({_id:row._id},{$set:{status:'failed',lastErrorCode:'PROVIDER_REJECTED_REQUEST'}});continue;}
      const result=await response.json(),providerId=row.channel==='email'?result.id:result.sid;
      if(typeof providerId!=='string'||!providerId)throw new Error('Missing provider confirmation');
      await TalentDelivery.updateOne({_id:row._id},{$set:{status:'provider_accepted',providerId,acceptedAt:new Date()},$unset:{lastErrorCode:1}});
      if(row.purpose==='credentials')await TalentRegistration.updateOne({_id:reg._id,credentialVersion:reg.credentialVersion},{$unset:{credentialCiphertext:1,passwordSetupCiphertext:1}});
    }catch(error){const failure=emailFailureDetails(error);await TalentDelivery.updateOne({_id:row._id},{$set:{status:failure.definitive?'failed':'unknown',lastErrorCode:failure.code}});}
  }
}
