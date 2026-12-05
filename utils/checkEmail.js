import nodemailer from 'nodemailer';
import { readConfig } from '../config/env.js';
import { emailProvider,emailReady,brevoTransportOptions } from '../services/talentEmail.js';
const config=readConfig().talent;
if(emailProvider(config)!=='brevo'||!emailReady(config)){
  console.error('Brevo SMTP is not configured. Set EMAIL_PROVIDER=brevo, BREVO_SMTP_USER, BREVO_SMTP_KEY and verified EMAIL_FROM in backend/.env.');process.exitCode=1;
}else{
  const transport=nodemailer.createTransport(brevoTransportOptions(config));
  try{await transport.verify();console.log('PASS Brevo SMTP connection and authentication. No email was sent. Sender/domain verification is checked in Brevo.');}
  catch(error){console.error('FAIL Brevo SMTP verification:',['EAUTH','ECONNECTION','ETIMEDOUT','ESOCKET'].includes(error.code)?error.code:'SMTP_ERROR');process.exitCode=1;}
  finally{transport.close();}
}
