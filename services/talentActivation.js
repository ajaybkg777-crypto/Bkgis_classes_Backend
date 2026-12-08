import { gatewayReady } from './talentGateway.js';
import { fail } from '../middleware/auth.js';

// Exam publication and payment activation are separate administrator choices.
// Final schedule/syllabus may be announced later; payment credentials must be ready.
export function paymentActivationRequired(current,input,config){
  if(input.paymentHold!==false||current.paymentHold===false)return false;
  if(!gatewayReady(config)||!/^[a-f0-9]{64}$/i.test(config.fileKey||''))throw fail(400,'PAYMENT_NOT_READY','Configure Razorpay checkout keys and private storage before enabling payments');
  if(config.keyId.startsWith('rzp_live_')&&!config.webhookSecret)throw fail(400,'WEBHOOK_NOT_READY','Configure the live Razorpay webhook secret before enabling live payments');
  return true;
}

export async function verifyPaymentConnection(gateway){
  try{await gateway.findOrder('bkg-configuration-check');}
  catch(error){
    // Provider authentication failure is not an expired administrator session.
    if(error.code==='GATEWAY_AUTH_FAILED')throw fail(502,'GATEWAY_AUTH_FAILED','Razorpay authentication failed. Check the live key pair in the Render backend environment');
    throw error;
  }
}
