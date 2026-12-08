import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { randomBytes,randomInt,createCipheriv,createDecipheriv,hkdfSync,createHash } from 'node:crypto';
const dummyHash=bcrypt.hashSync('unusable-talent-login-placeholder',12);
const key=config=>Buffer.from(hkdfSync('sha256',Buffer.from(config.fileKey,'hex'),Buffer.alloc(0),'BKG student login credentials',32));
export async function issueStudentCredentials(config){
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const password=Array.from({length:10},()=>alphabet[randomInt(alphabet.length)]).join(''),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(config),iv);
  const encrypted=Buffer.concat([cipher.update(password,'utf8'),cipher.final()]);
  return {password,passwordHash:await bcrypt.hash(password,12),credentialCiphertext:Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64')};
}
export function readStudentPassword(ciphertext,config){
  if(!ciphertext)return null;const data=Buffer.from(ciphertext,'base64'),decipher=createDecipheriv('aes-256-gcm',key(config),data.subarray(0,12));decipher.setAuthTag(data.subarray(12,28));return Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString('utf8');
}
export async function verifyStudentPassword(reg,password){
  const matches=await bcrypt.compare(password,reg?.passwordHash||dummyHash);return !!reg?.passwordHash&&matches;
}
export const createStudentSession=(reg,config)=>jwt.sign({scope:'talent-student',registrationId:reg.registrationId,version:reg.credentialVersion||1},config.jwtSecret,{algorithm:'HS256',expiresIn:'1h',issuer:'bkg-talent',audience:'bkg-talent-student',subject:String(reg._id)});
export function readStudentSession(token,config){
  try{const payload=jwt.verify(token,config.jwtSecret,{algorithms:['HS256'],issuer:'bkg-talent',audience:'bkg-talent-student'});if(payload.scope!=='talent-student')return null;return payload;}catch{return null;}
}
export function credentialResponse(reg,config){
  if(reg.registrationStatus!=='REGISTRATION_CONFIRMED'||reg.paymentStatus!=='PAYMENT_SUCCESS'||!reg.checkoutCredentialCiphertext||!(reg.checkoutCredentialsExpiresAt>new Date()))return null;
  return {registrationId:reg.registrationId,password:readStudentPassword(reg.checkoutCredentialCiphertext,config)};
}
export function createPasswordSetup(config){
  const token=randomBytes(32).toString('base64url'),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(config),iv),encrypted=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return {token,passwordSetupHash:createHash('sha256').update(token).digest('hex'),passwordSetupCiphertext:Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64'),passwordSetupExpiresAt:new Date(Date.now()+86400000)};
}
