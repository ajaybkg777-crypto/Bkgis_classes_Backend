import test from 'node:test';
import assert from 'node:assert/strict';
import {dropTalentTestDatabase} from '../utils/dropTalentTestDatabase.js';
test('isolated test cleanup respects a readWrite database user without requesting administrator privileges',async()=>{
 const name='bkg_talent_test_'+'a'.repeat(16),dropped=[];let listed=0;
 const connection={name,readyState:1,dropDatabase:async()=>{throw Object.assign(new Error('user is not allowed to do action [dropDatabase]'),{code:8000});},db:{listCollections:()=>({toArray:async()=>{listed++;return [{name:'registrations'},{name:'payments'}];}}),collection:name=>({drop:async()=>dropped.push(name)})}};
 await dropTalentTestDatabase(connection,name);assert.equal(listed,1);assert.deepEqual(dropped,['registrations','payments']);
 for(const target of ['bkgschool',name+'x','bkg_talent_test_invalid'])await assert.rejects(dropTalentTestDatabase(connection,target),/Refusing cleanup/);
 assert.equal(listed,1);
});
