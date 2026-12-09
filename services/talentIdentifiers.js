import { randomInt } from 'node:crypto';
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const registrationIdPattern=/^(?:BKG-(?:[A-HJ-NP-Z2-9]{8}|(?!0+$)\d{6,12})|BKG-TSE-[A-F0-9]{14})$/;
export const validRegistrationId=value=>typeof value==='string'&&registrationIdPattern.test(value);
export const createRegistrationId=()=> 'BKG-'+Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');
export function serialRegistrationId(sequence){
  if(!Number.isSafeInteger(sequence)||sequence<1||sequence>999999999999)throw new RangeError('Invalid registration sequence');
  return 'BKG-'+String(sequence).padStart(6,'0');
}
