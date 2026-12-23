import test from 'node:test';
import assert from 'node:assert/strict';
import {schoolKey,branchKey,similarity} from '../services/schools.js';
test('formatting normalization preserves Unicode and branch digits',()=>{assert.equal(schoolKey(' BKG INTERNATIONAL School! '),schoolKey('BKGINTERNATIONALSCHOOL'));assert.notEqual(schoolKey('KV No. 1'),schoolKey('KV No. 2'));assert.ok(schoolKey('\u0935\u093f\u0926\u094d\u092f\u093e\u0932\u092f'));});
test('branch identity separates locations',()=>{assert.notEqual(branchKey({state:'MP',district:'Khargone',city:'A'}),branchKey({state:'MP',district:'Khargone',city:'B'}));});
test('fuzzy detection suggests abbreviations without declaring identity',()=>{assert.equal(similarity('St Jude Hr Sec School','Saint Jude Higher Secondary School'),1);assert.ok(similarity('Kendriya Vidyalaya','Kendriya Vidhyalaya')>.85);assert.ok(similarity('ABC School','XYZ College')<.55);});
