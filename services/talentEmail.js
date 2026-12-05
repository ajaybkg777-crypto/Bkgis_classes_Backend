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
