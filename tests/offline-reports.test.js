import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { offlinePdf } from '../services/offlineExam.js';
test('offline printable reports paginate long names and instructions',async()=>{
  const row={registration:{registrationId:'BKG-TSE-00000000000000',profile:{name:'परीक्षण विद्यार्थी '+'W'.repeat(150),fatherName:'परीक्षण अभिभावक '+'W'.repeat(150),className:'12',schoolName:'W'.repeat(250)}},centre:{name:'Test-only examination centre',address:'Long address '.repeat(35)},rollNumber:'TEST-0001'};
  const settings={schoolName:'BKG International School, Khargone',examDate:new Date(),reportingTime:new Date(),instructions:'Follow the school examination instructions. '.repeat(60)};
  const output=new URL('../../.test-artifacts/talent/',import.meta.url);await mkdir(output,{recursive:true});
  for(const [kind,name,rows]of [['Admit card','long-admit-card',[row]],['Attendance sheet','long-attendance',Array.from({length:9},()=>row)]]){
    const pdf=await offlinePdf(kind,rows,settings);assert.equal(pdf.subarray(0,4).toString(),'%PDF');await writeFile(new URL(name+'.pdf',output),pdf);
  }
});
