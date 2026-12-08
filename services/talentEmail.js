import nodemailer from 'nodemailer';
export const emailProvider=config=>config.emailProvider||'resend';
export const emailReady=config=>!!(config.emailFrom&&(emailProvider(config)==='brevo'?config.brevoUser&&config.brevoKey:config.resendKey));
export function brevoTransportOptions(config){
  const port=Number(config.brevoPort||587);
  if(![465,587,2525].includes(port))throw new Error('INVALID_SMTP_PORT');
  return {host:config.brevoHost||'smtp-relay.brevo.com',port,secure:port===465,requireTLS:port!==465,auth:{user:config.brevoUser,pass:config.brevoKey},tls:{minVersion:'TLSv1.2'},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true};
}
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function emailHtml(subject,text,actionUrl,{actionLabel='Set your password',credentials}={}){
  const safeAction=actionUrl&&/^https?:\/\//.test(actionUrl)?actionUrl:null;
  const safeChangePassword=credentials?.changePasswordUrl&&/^https?:\/\//.test(credentials.changePasswordUrl)?credentials.changePasswordUrl:null;
  const changePasswordAction=safeChangePassword?`<p style="margin:0 0 20px;line-height:1.8"><a href="${escapeHtml(safeChangePassword)}" style="color:#173b63;font-weight:bold;text-decoration:underline">Change password</a><br><span style="font-size:13px;color:#63768a">Sign in with the details above to choose a new password.</span></p>`:'';
  const action=safeAction?`<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0"><tr><td style="background:#173b63;border-radius:8px"><a href="${escapeHtml(safeAction)}" style="display:inline-block;padding:14px 22px;color:#ffffff;text-decoration:none;font-weight:bold">${escapeHtml(actionLabel)}</a></td></tr></table>`:'';
  const card=credentials?`<p style="line-height:1.8">Hello ${escapeHtml(credentials.studentName)},<br>Your BKG Talent Search registration is confirmed and your payment has been verified. Keep your student login details below.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f6fb;border:1px solid #dce5ef;border-radius:10px;margin:22px 0"><tr><td style="padding:18px 20px 6px;font-size:12px;color:#63768a">REGISTRATION NUMBER</td></tr><tr><td style="padding:0 20px 18px;font:bold 21px monospace;color:#173b63;word-break:break-word">${escapeHtml(credentials.registrationId)}</td></tr><tr><td style="padding:0 20px 6px;font-size:12px;color:#63768a">PASSWORD</td></tr><tr><td style="padding:0 20px 20px;font:bold 21px monospace;color:#173b63;word-break:break-word">${escapeHtml(credentials.password)}</td></tr></table><p style="line-height:1.8">Sign in to view your confirmed registration and download your admit card when it is published.</p><p style="line-height:1.8">Your registration fee is ${escapeHtml(credentials.fee)}. Your payment has been verified successfully. Keep this confirmation for your records.</p><p style="line-height:1.8">You can keep this password or change it after signing in. Once you change it, only your new password will work.</p>`:`<p style="white-space:pre-line;line-height:1.8">${escapeHtml(text)}</p>`;
  return `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:20px 12px;background:#f4f6fa;font-family:Arial,sans-serif;color:#20364f"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:auto;background:white;border:1px solid #dce5ef;border-radius:14px;overflow:hidden"><tr><td style="padding:28px 24px;background:#173b63;color:#ffffff"><div style="font-size:12px;letter-spacing:2px;font-weight:bold;color:#ebcc80">BKG CLASSES</div><h1 style="font-size:23px;line-height:1.4;margin:12px 0 0">Talent Search Examination</h1></td></tr><tr><td style="padding:24px"><h2 style="margin:0 0 18px;font-size:20px;line-height:1.5;word-break:break-word">${escapeHtml(subject)}</h2>${card}${action}${changePasswordAction}<div style="border-top:1px solid #e1e7ef;padding-top:18px;margin-top:24px;font-size:13px;line-height:1.8;color:#63768a"><strong style="color:#173b63">Need help?</strong><br><a href="tel:9203171375" style="color:#173b63">9203171375</a> &nbsp; | &nbsp; <a href="mailto:ajaybkg777@gmail.com" style="color:#173b63;word-break:break-word">ajaybkg777@gmail.com</a></div></td></tr><tr><td style="padding:18px 24px;background:#f8fafc;border-top:1px solid #e1e7ef;font-size:12px;line-height:1.7;color:#718097">This is an automatic email from BKG CLASSES. Keep your login details private and do not share them with others.</td></tr></table></body></html>`;
}
export async function sendTalentEmail(config,{to,subject,text,idempotencyKey,actionUrl,actionLabel,credentials},{fetcher=fetch,transportFactory=nodemailer.createTransport}={}){
  if(!emailReady(config))throw Object.assign(new Error('EMAIL_NOT_CONFIGURED'),{code:'EMAIL_NOT_CONFIGURED'});
  if(emailProvider(config)==='brevo'){
    const transport=transportFactory(brevoTransportOptions(config));
    try{
      const result=await transport.sendMail({from:{name:config.emailFromName||'BKG CLASSES',address:config.emailFrom},to,subject,text,html:emailHtml(subject,text,actionUrl,{actionLabel,credentials}),headers:{'X-Mailin-custom':'bkg_delivery:'+idempotencyKey},messageId:'<bkg-'+idempotencyKey+'@'+config.emailFrom.split('@').at(-1)+'>'});
      if(!result.accepted?.some(value=>String(value).toLowerCase()===to.toLowerCase())||!result.messageId)throw Object.assign(new Error('SMTP_RECIPIENT_NOT_ACCEPTED'),{code:'SMTP_REJECTED'});
      return {providerId:result.messageId};
    }finally{transport.close?.();}
  }
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+config.resendKey,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify({from:config.emailFrom,to:[to],subject,text,html:emailHtml(subject,text,actionUrl,{actionLabel,credentials})}),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Object.assign(new Error('EMAIL_PROVIDER_REJECTED'),{code:'PROVIDER_REJECTED'});
  const result=await response.json();if(!result.id)throw new Error('EMAIL_PROVIDER_OUTCOME_UNKNOWN');return {providerId:result.id};
}

// Never persist raw SMTP responses: they can include recipient addresses or credentials.
export function emailFailureDetails(error={}){
  const response=String(error.response||error.message||'');
  if(error.responseCode===525||/unauthori[sz]ed ip/i.test(response))return {code:'SMTP_IP_NOT_AUTHORIZED',definitive:true,message:'Authorize the Render outbound IP ranges in Brevo SMTP security.'};
  if(/account.*(?:not activated|suspended|blocked)|smtp.*not.*activated/i.test(response))return {code:'SMTP_ACCOUNT_RESTRICTED',definitive:true,message:'Review transactional email activation or account restrictions in Brevo.'};
  if(error.responseCode===535||error.code==='EAUTH')return {code:'SMTP_AUTH_FAILED',definitive:true,message:'Check BREVO_SMTP_USER and the SMTP key in Render. An API key or account password cannot be used as the SMTP key.'};
  if(/(?:sender|domain).*(?:not verified|not validated|invalid|not authori[sz]ed)/i.test(response))return {code:'SMTP_SENDER_REJECTED',definitive:true,message:'Verify the EMAIL_FROM sender and its domain in Brevo.'};
  if(error.code==='EMAIL_NOT_CONFIGURED')return {code:'EMAIL_NOT_CONFIGURED',definitive:true,message:'Configure Brevo SMTP login, key and verified EMAIL_FROM in Render.'};
  if(error.code==='ETIMEDOUT')return {code:'SMTP_CONNECTION_TIMEOUT',definitive:false,message:'SMTP connection timed out. Check the port and Render outbound connectivity.'};
  if(['ECONNECTION','ESOCKET','EDNS','ENOTFOUND'].includes(error.code))return {code:'SMTP_CONNECTION_FAILED',definitive:false,message:'Check the SMTP server, port, TLS and outbound connectivity.'};
  if(['SMTP_REJECTED','PROVIDER_REJECTED'].includes(error.code)||(Number.isInteger(error.responseCode)&&error.responseCode>=400&&error.responseCode<=599))return {code:'PROVIDER_REJECTED_REQUEST',definitive:true,message:'The email provider rejected this request. Check sender verification, account restrictions and Brevo logs.'};
  return {code:'PROVIDER_OUTCOME_UNKNOWN',definitive:false,message:'The provider outcome could not be confirmed. Review Brevo logs before retrying.'};
}
export async function verifyTalentEmail(config,{transportFactory=nodemailer.createTransport}={}){
  if(emailProvider(config)!=='brevo')return {success:false,code:'SMTP_PROVIDER_UNSUPPORTED',message:'This connection check supports Brevo SMTP.'};
  if(!emailReady(config))return {success:false,...emailFailureDetails({code:'EMAIL_NOT_CONFIGURED'})};
  let transport;
  try{
    transport=transportFactory(brevoTransportOptions(config));await transport.verify();
    return {success:true,code:'SMTP_AUTHENTICATED',message:'SMTP connection and login succeeded. No email was sent. Sender verification and inbox delivery still require a test email.'};
  }catch(error){return {success:false,...emailFailureDetails(error)};}
  finally{transport?.close?.();}
}
