import test from 'node:test';import assert from 'node:assert/strict';import {createRegistrationId,validRegistrationId,serialRegistrationId} from '../services/talentIdentifiers.js';
test('short IDs use readable random characters and legacy IDs remain accepted',()=>{for(let i=0;i<100;i++){const id=createRegistrationId();assert.equal(id.length,12);assert.match(id,/^BKG-[A-HJ-NP-Z2-9]{8}$/);assert.equal(validRegistrationId(id),true);}assert.equal(validRegistrationId('BKG-TSE-0123456789ABCD'),true);for(const value of ['BKG-00000000','BKG-IIIIIIII','BKG-AAAA','BKG-TSE-AAAA',null,{$ne:''}])assert.equal(validRegistrationId(value),false);});
test('serial IDs are zero-padded, grow safely and never permit zero or malformed numbers',()=>{
 assert.equal(serialRegistrationId(1),'BKG-000001');assert.equal(serialRegistrationId(42),'BKG-000042');assert.equal(serialRegistrationId(1000000),'BKG-1000000');
 for(const n of [1,42,999999,1000000,999999999999])assert.equal(validRegistrationId(serialRegistrationId(n)),true);
 for(const n of [0,-1,1.5,'1',NaN,1000000000000])assert.throws(()=>serialRegistrationId(n));
 for(const id of ['BKG-000000','BKG-00001','BKG-000001x','BKG-0000000000000'])assert.equal(validRegistrationId(id),false);
});
