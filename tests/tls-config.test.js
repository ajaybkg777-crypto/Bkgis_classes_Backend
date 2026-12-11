import test from 'node:test';
import assert from 'node:assert/strict';
import {readConfig} from '../config/env.js';
test('configuration refuses TLS bypass flags without exposing credentials',()=>{
 const env={NODE_ENV:'production',MONGODB_URI:'mongodb+srv://user:private@cluster.example/db',CLIENT_ORIGINS:'https://bkgclasses.in',JWT_SECRET:'x'.repeat(48)};
 assert.doesNotThrow(()=>readConfig(env));
 assert.throws(()=>readConfig({...env,NODE_TLS_REJECT_UNAUTHORIZED:'0'}),/verification/);
 for(const option of ['tls=false','ssl=false','sslValidate=false','tlsInsecure=true','tlsAllowInvalidCertificates=true','tlsAllowInvalidHostnames=true','TLSALLOWINVALIDHOSTNAMES=true','tls=true&tls=false']){
  assert.throws(()=>readConfig({...env,MONGODB_URI:env.MONGODB_URI+'?'+option}),error=>!error.message.includes('private')&&/TLS/.test(error.message));
 }
 assert.doesNotThrow(()=>readConfig({...env,MONGODB_URI:env.MONGODB_URI+'?tls=true&tlsAllowInvalidCertificates=false'}));
});
