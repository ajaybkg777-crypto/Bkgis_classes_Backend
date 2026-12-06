import { readConfig } from '../config/env.js';
import { verifyTalentEmail } from '../services/talentEmail.js';
const result=await verifyTalentEmail(readConfig().talent);
console.log(result.code+': '+result.message);
if(!result.success)process.exitCode=1;
