import {fail} from '../middleware/auth.js';
import {AuditLog} from '../models/Content.js';
import {School} from '../models/School.js';
export const schoolKey=value=>String(value||'').normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{M}\p{N}]/gu,'');
export const stateKey=value=>['mp','madhyapradesh','madhayapradesh','madhypradesh'].includes(schoolKey(value))?'madhyapradesh':schoolKey(value);
export const districtKey=value=>['khargon','khargone','khargonewestnimar'].includes(schoolKey(value))?'khargone':schoolKey(value);
export const branchKey=p=>[stateKey(p.state),districtKey(p.district),schoolKey(p.city)].join(':');
export const genericSchoolName=value=>/^(?:pmshri|pmshree)?(?:kv|kvs|kendriyavidyalaya|kendriyavidhyalaya)(?:school)?$/.test(schoolKey(value));

export function similarity(a,b){
  const expand=s=>schoolKey(s.replace(/\b(hr|sec|st)\b/gi,v=>({hr:'higher',sec:'secondary',st:'saint'}[v.toLowerCase()])));
  a=expand(a);b=expand(b);if(!a||!b)return 0;
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}
  return 1-row[b.length]/Math.max(a.length,b.length);
}
export async function resolveSchool(profile,session,selectedId){
  const key=schoolKey(profile.schoolName),branch=branchKey(profile);
  if(!key)throw fail(400,'INVALID_SCHOOL','Enter a school name containing letters or numbers');
  if(selectedId!==undefined&&(typeof selectedId!=='string'||!/^[a-f0-9]{24}$/.test(selectedId)))throw fail(400,'INVALID_SCHOOL','Choose a valid school');
  let school=selectedId?await School.findOne({_id:selectedId,keys:key}).session(session):await School.findOne({branch,keys:key}).session(session);
  if(selectedId&&!school)throw fail(409,'SCHOOL_CHANGED','Choose your school again');
  const visited=new Set();
  while(school?.mergedInto){if(visited.has(String(school._id)))throw fail(409,'SCHOOL_CONFLICT','School links require administrator review');visited.add(String(school._id));school=await School.findById(school.mergedInto).session(session);}
  if(!selectedId&&!school&&!genericSchoolName(profile.schoolName)){
    const districtScope=[stateKey(profile.state),districtKey(profile.district)].join(':')+':';
    const matches=await School.find({keys:key}).session(session);
    const roots=new Map();
    for(let match of matches){if(!match.branch.startsWith(districtScope))continue;const seen=new Set();while(match?.mergedInto&&!seen.has(String(match._id))){seen.add(String(match._id));match=await School.findById(match.mergedInto).session(session);}if(match?.verified&&!match.mergedInto)roots.set(String(match._id),match);}
    if(roots.size===1)school=[...roots.values()][0];
  }

  if(!school){[school]=await School.create([{name:profile.schoolName,branch,keys:[key],identity:branch+'|'+key}],{session});await AuditLog.create([{action:'school-created',resource:'schools',recordId:String(school._id)}],{session});}
  // Touch the master in the same transaction so a concurrent merge conflicts and retries.
  await School.updateOne({_id:school._id},{$inc:{revision:1}},{session});
  return school;
}
export async function schoolFields(profile,session,selectedId){const school=await resolveSchool(profile,session,selectedId);return {schoolId:school._id,originalSchoolName:profile.schoolName};}
