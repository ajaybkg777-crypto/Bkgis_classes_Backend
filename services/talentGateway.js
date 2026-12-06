import { createHmac,timingSafeEqual } from 'node:crypto';
import Razorpay from 'razorpay';
import { fail } from '../middleware/auth.js';
export function signatureMatches(message,signature,secret){
  if(typeof signature!=='string'||!/^[a-f0-9]{64}$/i.test(signature)||!secret)return false;
  const expected=createHmac('sha256',secret).update(message).digest();return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
export function gatewayReady(config){return /^rzp_(test|live)_[A-Za-z0-9]+$/.test(config?.keyId||'')&&!!config.keySecret;}
export function razorpayGateway(config,{clientFactory=options=>new Razorpay(options)}={}){
  let client;
  async function request(operation){
    if(!gatewayReady(config))throw fail(503,'PAYMENT_UNAVAILABLE','Online payment is not configured. Contact the BKG CLASSES office');
    try{
      if(!client){client=clientFactory({key_id:config.keyId,key_secret:config.keySecret});
        // Bound the SDK's underlying Axios requests, including order creation.
        if(client.api?.rq?.defaults)client.api.rq.defaults.timeout=12000;
      }
      return await operation(client);
    }catch(error){
      const status=Number(error.statusCode||error.response?.status),definitiveGatewayRejection=status>=400&&status<500&&status!==408;
      if(status===401)throw Object.assign(fail(401,'GATEWAY_AUTH_FAILED','Razorpay authentication failed. Contact BKG CLASSES to check the configured payment keys'),{definitiveGatewayRejection:true});
      if(Number.isFinite(status))throw Object.assign(fail(500,'GATEWAY_REQUEST_FAILED','Razorpay could not complete this request. Please retry later'),{definitiveGatewayRejection});
      throw Object.assign(fail(503,'GATEWAY_UNREACHABLE','Payment provider is unavailable. Your registration is saved; check payment status before retrying'),{definitiveGatewayRejection:false});
    }
  }
  return {
    createOrder:body=>{
      if(!Number.isSafeInteger(body?.amount)||body.amount<100)throw fail(400,'INVALID_ORDER_AMOUNT','The minimum order amount is 100 paise');
      if(body.currency!=='INR'||typeof body.receipt!=='string'||!body.receipt||body.receipt.length>40)throw fail(400,'INVALID_ORDER','Invalid currency or receipt');
      return request(api=>api.orders.create(body));
    },
    fetchOrder:id=>request(api=>api.orders.fetch(id)),
    findOrder:async receipt=>{const data=await request(api=>api.orders.all({receipt,count:100}));return data.items?.filter(o=>o.receipt===receipt)||[];},
    fetchPayment:id=>request(api=>api.payments.fetch(id)),
    orderPayments:id=>request(api=>api.orders.fetchPayments(id)),
  };
}
