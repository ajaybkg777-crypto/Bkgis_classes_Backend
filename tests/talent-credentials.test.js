import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { issueStudentCredentials,readStudentPassword,verifyStudentPassword,createStudentSession,readStudentSession } from '../services/talentCredentials.js';
test('student passwords are random, hashed and encrypted; sessions reject expiry and incorrect scopes',async()=>{
  const config={fileKey:randomBytes(32).toString('hex'),jwtSecret:randomBytes(48).toString('hex')};
  const first=await issueStudentCredentials(config),second=await issueStudentCredentials(config);
  assert.equal(first.password.length,10);assert.match(first.password,/^[A-HJ-NP-Za-hjkmnp-z2-9]{10}$/);assert.notEqual(first.password,second.password);assert.notEqual(first.passwordHash,first.password);assert.equal(readStudentPassword(first.credentialCiphertext,config),first.password);
  assert.equal(await verifyStudentPassword(first,first.password),true);assert.equal(await verifyStudentPassword(first,'incorrect'),false);assert.equal(await verifyStudentPassword(null,first.password),false);
  const reg={_id:'a'.repeat(24),registrationId:'BKG-TSE-00000000000000',credentialVersion:1},token=createStudentSession(reg,config),session=readStudentSession(token,config);
  assert.equal(session.registrationId,reg.registrationId);assert.equal(session.exp-session.iat,3600);
  const expired=jwt.sign({scope:'talent-student'},config.jwtSecret,{expiresIn:-1,issuer:'bkg-talent',audience:'bkg-talent-student'});assert.equal(readStudentSession(expired,config),null);
  const wrongScope=jwt.sign({scope:'admin'},config.jwtSecret,{issuer:'bkg-talent',audience:'bkg-talent-student'});assert.equal(readStudentSession(wrongScope,config),null);
});
