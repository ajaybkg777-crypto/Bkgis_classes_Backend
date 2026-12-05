import test from 'node:test';
import assert from 'node:assert/strict';
import { gatewayReady,razorpayGateway } from '../services/talentGateway.js';
const config={keyId:'rzp_test_synthetic',keySecret:'synthetic-test-secret'};
test('Razorpay SDK validates paise amounts and receipts before requests; webhook secret is independent',async()=>{
  assert.equal(gatewayReady(config),true);let calls=0,options;
  const client={api:{rq:{defaults:{}}},orders:{create:async body=>{calls++;return{id:'order_Synthetic1',...body};},fetch:async id=>({id}),all:async()=>({items:[{id:'order_Synthetic1',receipt:'receipt-1'},{id:'order_Other',receipt:'other'}]}),fetchPayments:async id=>({order_id:id,items:[]})},payments:{fetch:async id=>({id})}};
  const gateway=razorpayGateway(config,{clientFactory:value=>{options=value;return client;}});
  for(const amount of [0,99,-1,100.1,'100',NaN])assert.throws(()=>gateway.createOrder({amount,currency:'INR',receipt:'receipt-1'}),{status:400});
  assert.equal(calls,0);assert.throws(()=>gateway.createOrder({amount:100,currency:'USD',receipt:'receipt-1'}),{status:400});
  const order=await gateway.createOrder({amount:100,currency:'INR',receipt:'receipt-1'});assert.equal(order.amount,100);assert.equal(options.key_secret,config.keySecret);assert.equal(client.api.rq.defaults.timeout,12000);
  assert.equal((await gateway.findOrder('receipt-1')).length,1);assert.equal((await gateway.fetchOrder(order.id)).id,order.id);assert.equal((await gateway.orderPayments(order.id)).items.length,0);assert.equal((await gateway.fetchPayment('pay_Synthetic1')).id,'pay_Synthetic1');
});
test('Razorpay auth errors return 401, API errors 500 and uncertain network failures stay unconfirmed',async()=>{
  for(const [error,status,definitive]of [[{statusCode:401},401,true],[{statusCode:400},500,true],[{statusCode:500},500,false],[new Error('network unavailable'),503,false]]){
    const gateway=razorpayGateway(config,{clientFactory:()=>({orders:{create:async()=>{throw error;}}})});
    await assert.rejects(gateway.createOrder({amount:10000,currency:'INR',receipt:'receipt-1'}),e=>e.status===status&&e.definitiveGatewayRejection===definitive&&!e.message.includes(config.keySecret));
  }
  await assert.rejects(razorpayGateway({}).fetchOrder('order_Synthetic1'),{status:503});
});
