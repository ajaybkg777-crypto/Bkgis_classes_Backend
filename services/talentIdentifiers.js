import { randomInt } from 'node:crypto';
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const registrationIdPattern=/^(?:BKG-[A-HJ-NP-Z2-9]{8}|BKG-TSE-[A-F0-9]{14})$/;
export const validRegistrationId=value=>typeof value==='string'&&registrationIdPattern.test(value);
export const createRegistrationId=()=> 'BKG-'+Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');
