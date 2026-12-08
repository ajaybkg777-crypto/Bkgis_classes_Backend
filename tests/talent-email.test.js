import test from 'node:test';
import assert from 'node:assert/strict';
import { emailFailureDetails,verifyTalentEmail,emailReady,brevoTransportOptions,sendTalentEmail,emailHtml } from '../services/talentEmail.js';
const config={emailProvider:'brevo',brevoUser:'synthetic-user',brevoKey:'synthetic-secret',emailFrom:'registration@example.test',emailFromName:'BKG CLASSES'};
test('Brevo SMTP uses mandatory TLS and never reports unaccepted recipients as sent',async()=>{
  assert.equal(emailReady(config),true);assert.equal(emailReady({...config,brevoKey:''}),false);
  const options=brevoTransportOptions(config);assert.equal(options.port,587);assert.equal(options.requireTLS,true);assert.equal(options.tls.minVersion,'TLSv1.2');assert.equal(options.logger,false);
  assert.equal(brevoTransportOptions({...config,brevoPort:465}).secure,true);assert.throws(()=>brevoTransportOptions({...config,brevoPort:25}));
  let closed=false,mail;const transportFactory=given=>{assert.equal(given.auth.pass,'synthetic-secret');return{sendMail:async value=>{mail=value;return{accepted:['student@example.test'],messageId:'<test@example.test>'};},close(){closed=true;}};};
  const result=await sendTalentEmail(config,{to:'student@example.test',subject:'Registration <script>',text:'Student <img src=x>\nSaved, payment pending.',idempotencyKey:'test-delivery'},{transportFactory});
  assert.equal(result.providerId,'<test@example.test>');assert.equal(closed,true);assert.equal(mail.from.address,config.emailFrom);assert.ok(mail.html.includes('&lt;img src=x&gt;'));assert.ok(!mail.html.includes('<script>'));
  await assert.rejects(sendTalentEmail(config,{to:'student@example.test',subject:'Test',text:'Test',idempotencyKey:'second'},{transportFactory:()=>({sendMail:async()=>({accepted:[],messageId:'id'}),close(){}})}),{code:'SMTP_REJECTED'});
});
test('email HTML escapes student-provided text and Resend remains available as an explicit provider',async()=>{
  assert.ok(emailHtml('Title','<b>Student</b>').includes('&lt;b&gt;Student&lt;/b&gt;'));
  let request;const result=await sendTalentEmail({emailProvider:'resend',resendKey:'synthetic',emailFrom:'registration@example.test'},{to:'student@example.test',subject:'Test',text:'Saved',idempotencyKey:'unique'}, {fetcher:async(url,options)=>{request={url,options};return new Response(JSON.stringify({id:'resend-test'}),{status:200});}});
  assert.equal(result.providerId,'resend-test');assert.equal(request.options.headers['Idempotency-Key'],'unique');
});

test('SMTP diagnostics distinguish IP blocks and credentials without exposing provider responses',async()=>{
  assert.equal(emailFailureDetails({code:'EAUTH',responseCode:525,response:'525 Unauthorized IP address'}).code,'SMTP_IP_NOT_AUTHORIZED');
  assert.equal(emailFailureDetails({code:'EAUTH',responseCode:535}).code,'SMTP_AUTH_FAILED');
  assert.equal(emailFailureDetails({code:'ETIMEDOUT'}).definitive,false);
  assert.equal(emailFailureDetails({responseCode:550,response:'sender is not verified'}).code,'SMTP_SENDER_REJECTED');
  let closed=false,sent=false;
  const result=await verifyTalentEmail(config,{transportFactory:()=>({verify:async()=>{throw {code:'EAUTH',responseCode:535,response:'sensitive-value-must-not-escape'};},sendMail(){sent=true;},close(){closed=true;}})});
  assert.equal(result.code,'SMTP_AUTH_FAILED');assert.equal(closed,true);assert.equal(sent,false);assert.ok(!JSON.stringify(result).includes('sensitive-value'));
  assert.equal((await verifyTalentEmail(config,{transportFactory:()=>({verify:async()=>{},close(){}})})).success,true);
});

test('professional credential cards escape every value and keep passwords out of links',()=>{const password='Gp4M7x2Q9r',html=emailHtml('Student login','Plain text','https://bkgclasses.in/talent-search/login',{actionLabel:'Open student portal',credentials:{studentName:'<img src=x onerror=alert(1)>',registrationId:'BKG-7M4K2P8R',password,fee:'INR 1.00'}});assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img src=x'));assert.ok(html.includes('REGISTRATION NUMBER'));assert.ok(html.includes('PASSWORD'));assert.ok(html.includes('9203171375'));assert.ok(html.includes('ajaybkg777@gmail.com'));assert.ok(![...html.matchAll(/href="([^"]*)"/g)].some(match=>match[1].includes(password)));assert.ok(!emailHtml('Test','Text','javascript:alert(1)').includes('href="javascript:'));});
test('credential email includes a safe password-change link without putting login secrets in its URL',()=>{
 const credentials={studentName:'Synthetic Student',registrationId:'BKG-7M4K2P8R',password:'SyntheticPassword',fee:'INR 1.00',changePasswordUrl:'https://bkgclasses.in/talent-search/login?next=change-password'};
 const html=emailHtml('Registration confirmed','Text','https://bkgclasses.in/talent-search/login',{actionLabel:'Open student portal',credentials});
 assert.ok(html.includes('REGISTRATION NUMBER'));assert.ok(html.includes('PASSWORD'));assert.ok(html.includes('>Change password</a>'));assert.ok(html.includes('href="'+credentials.changePasswordUrl+'"'));
 for(const [,url] of html.matchAll(/href="([^"]*)"/g)){assert.ok(!url.includes(credentials.password));assert.ok(!url.includes(credentials.registrationId));}
 assert.ok(!emailHtml('Title','Text',null,{credentials:{...credentials,changePasswordUrl:'javascript:alert(1)'}}).includes('href="javascript:'));
});
