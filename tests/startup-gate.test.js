import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {createStartupGate} from '../services/startupGate.js';
import {createApp} from '../app.js';
test('startup wait is bounded, shared, cancellable and releases queued requests once',async()=>{
 const gate=createStartupGate({timeoutMs:30,maxPending:2});const one=gate.wait(),controller=new AbortController(),two=gate.wait(controller.signal);
 assert.equal(await gate.wait(),false);controller.abort();assert.equal(await two,false);gate.open();assert.equal(await one,true);assert.equal(await gate.wait(),true);
 const slow=createStartupGate({timeoutMs:5});assert.equal(await slow.wait(),false);
});
test('health probes stay immediate while ordinary API requests await initialization',async()=>{
 let initialized=false;const gate=createStartupGate({timeoutMs:1000});
 const app=createApp({origins:['https://bkgclasses.in'],databaseReady:()=>initialized,waitForInitialization:gate.wait});
 assert.equal((await request(app).get('/api/v1/health')).status,200);assert.equal((await request(app).get('/api/v1/ready')).status,503);
 let completed=false;const pending=request(app).get('/api/v1/unknown').then(r=>{completed=true;return r;});
 await new Promise(resolve=>setTimeout(resolve,15));assert.equal(completed,false);initialized=true;gate.open();assert.equal((await pending).status,404);
 const blocked=createApp({origins:['https://bkgclasses.in'],databaseReady:()=>false,waitForInitialization:createStartupGate({timeoutMs:5}).wait});
 const response=await request(blocked).post('/api/v1/auth/login').set('Origin','https://bkgclasses.in').send({});assert.equal(response.status,503);assert.equal(response.body.error.code,'SERVICE_UNAVAILABLE');assert.equal(response.headers['retry-after'],'5');
});
