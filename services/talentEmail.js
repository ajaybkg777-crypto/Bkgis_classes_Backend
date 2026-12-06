import nodemailer from 'nodemailer';
export const emailProvider=config=>config.emailProvider||'resend';
export const emailReady=config=>!!(config.emailFrom&&(emailProvider(config)==='brevo'?config.brevoUser&&config.brevoKey:config.resendKey));
export function brevoTransportOptions(config){
  const port=Number(config.brevoPort||587);
  if(![465,587,2525].includes(port))throw new Error('INVALID_SMTP_PORT');
  return {host:config.brevoHost||'smtp-relay.brevo.com',port,secure:port===465,requireTLS:port!==465,auth:{user:config.brevoUser,pass:config.brevoKey},tls:{minVersion:'TLSv1.2'},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true};
}
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function emailHtml(subject,text,actionUrl){const action=actionUrl&&/^https?:\/\//.test(actionUrl)?`<p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 20px;background:#173b63;color:white;text-decoration:none;border-radius:6px">Set your password</a></p>`:'';return `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#20364f"><div style="background:#173b63;color:white;padding:24px"><h2>BKG Classes</h2><p>Talent Search Examination</p></div><div style="padding:24px"><h3>${escapeHtml(subject)}</h3><p style="white-space:pre-line;line-height:1.7">${escapeHtml(text)}</p>${action}<p style="font-size:12px;color:#607087">This is an automatic transactional email from BKG Classes. Keep account access details private.</p></div></div>`;}
export async function sendTalentEmail(config,{to,subject,text,idempotencyKey,actionUrl},{fetcher=fetch,transportFactory=nodemailer.createTransport}={}){
  if(!emailReady(config))throw Object.assign(new Error('EMAIL_NOT_CONFIGURED'),{code:'EMAIL_NOT_CONFIGURED'});
  if(emailProvider(config)==='brevo'){
    const transport=transportFactory(brevoTransportOptions(config));
    try{
      const result=await transport.sendMail({from:{name:config.emailFromName||'BKG Classes',address:config.emailFrom},to,subject,text,html:emailHtml(subject,text,actionUrl),headers:{'X-Mailin-custom':'bkg_delivery:'+idempotencyKey},messageId:'<bkg-'+idempotencyKey+'@'+config.emailFrom.split('@').at(-1)+'>'});
      if(!result.accepted?.some(value=>String(value).toLowerCase()===to.toLowerCase())||!result.messageId)throw Object.assign(new Error('SMTP_RECIPIENT_NOT_ACCEPTED'),{code:'SMTP_REJECTED'});
      return {providerId:result.messageId};
    }finally{transport.close?.();}
  }
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+config.resendKey,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify({from:config.emailFrom,to:[to],subject,text,html:emailHtml(subject,text,actionUrl)}),signal:AbortSignal.timeout(15000)});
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
