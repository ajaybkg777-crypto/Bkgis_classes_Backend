import { readConfig } from '../config/env.js';
import { gatewayReady,razorpayGateway } from '../services/talentGateway.js';
const config=readConfig().talent;
try{
  if(!gatewayReady(config))throw new Error('Configure Razorpay key ID and key secret in backend/.env');
  if(!config.keyId.startsWith('rzp_test_'))throw new Error('This checker only accepts test-mode keys');
  const gateway=razorpayGateway(config);
  if(process.argv.includes('--create-test-order')){
    const receipt='BKG-SDK-CHECK-'+Date.now(),order=await gateway.createOrder({amount:10000,currency:'INR',receipt}),fetched=await gateway.fetchOrder(order.id);
    if(fetched.amount!==10000||fetched.currency!=='INR'||fetched.receipt!==receipt)throw new Error('Test order validation failed');
    console.log(JSON.stringify({status:'PASS',mode:'test',orderId:order.id,amount:order.amount,currency:order.currency,orderStatus:fetched.status,message:'Test order created and fetched. No payment was made; no application database records were created.'}));
  }else{await gateway.findOrder('BKG-SDK-READINESS-CHECK');console.log('PASS Razorpay test credentials and Orders API authentication. No order or payment was created.');}
}catch(error){console.error(error.status===401?'FAIL Razorpay rejected the configured test credentials.':error.message);process.exitCode=1;}
