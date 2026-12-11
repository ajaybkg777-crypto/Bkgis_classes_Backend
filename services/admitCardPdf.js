import PDFDocument from 'pdfkit';
import {fileURLToPath} from 'node:url';
export const examInstructions=[
 'Bring a clear printed copy of this admit card. Keep it available for verification at the examination centre.',
 'Carry an original photo ID: Aadhaar card, school photo ID, PAN card (if available), or another valid government photo ID. The name should match your registration. Contact BKG CLASSES before exam day if there is a mismatch or you do not have an accepted ID.',
 'Reach the assigned centre by the reporting time shown above and follow the staff instructions for identity verification and seating.',
 'Bring your own blue/black ballpoint pens and basic stationery. Share materials only with the invigilator’s permission.',
 'Mobile phones, smartwatches, calculators, notes and other electronic or study materials must not be used in the examination hall unless expressly permitted.',
 'Check your name, class, subject and centre before the exam. Inform BKG CLASSES of any error before exam day. Do not alter this admit card.',
 'Follow the invigilator’s directions. Unfair means, impersonation or disruptive behaviour may lead to disqualification. Keep this card until the examination process is complete.',
];
const time=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'long',timeStyle:'short'})+' IST':'To be announced';
export function admitCardPdf(rows,settings){
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:'A4',margin:40,bufferPages:true,info:{Title:'BKG Talent Search Examination — Admit Card',Author:'BKG CLASSES'}}),chunks=[];
  doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
  doc.font(fileURLToPath(new URL('../assets/NotoSansDevanagari.ttf',import.meta.url)));
  let y=0;
  function heading(reg,continued=false){
   doc.rect(0,0,596,103).fill('#173B63');doc.rect(0,103,596,4).fill('#BD943A');
   doc.fillColor('#FFFFFF').fontSize(22).text('BKG CLASSES',40,22,{width:515,align:'center'});
   doc.fontSize(11).text('BKG TALENT SEARCH EXAMINATION',40,56,{width:515,align:'center'});
   doc.fillColor('#E8CF91').fontSize(10).text(continued?'ADMIT CARD — CONTINUED':'ADMIT CARD / HALL TICKET',40,78,{width:515,align:'center'});
   y=126;
   if(reg?.registrationId?.startsWith('SAMPLE')){doc.fillColor('#9D342D').fontSize(10).text('SAMPLE ONLY — NOT VALID FOR ENTRY',40,y,{width:515,align:'center'});y+=25;}
  }
  function room(h,reg){if(y+h>750){doc.addPage();heading(reg,true);}}
  function section(title,reg){room(38,reg);doc.rect(40,y,515,24).fill('#EEF2F7');doc.fillColor('#173B63').fontSize(10).text(title,50,y+6,{width:495});y+=34;}
  function field(label,value,reg){const text=String(value||'—');doc.fontSize(10);const h=Math.max(doc.heightOfString(text,{width:348}),doc.heightOfString(label,{width:145}))+12;room(h,reg);doc.fillColor('#65748A').fontSize(9).text(label,48,y,{width:145});doc.fillColor('#172D46').fontSize(10).text(text,202,y,{width:345});y+=h;}
  if(!rows.length){heading();doc.fillColor('#173B63').text('No assigned students match these filters.',40,y);}
  rows.forEach((row,index)=>{
   if(index)doc.addPage();const reg=row.registration,p=reg.profile;heading(reg);
   doc.roundedRect(40,y,515,42,5).fill('#F7F3E8');doc.fillColor('#6C551E').fontSize(9).text('ROLL NUMBER',52,y+7);doc.fillColor('#173B63').fontSize(14).text(row.rollNumber||'Not assigned',52,y+21,{width:485});y+=56;
   section('CANDIDATE DETAILS',reg);field('Registration number',reg.registrationId,reg);field('Student name',p.name,reg);field("Father’s name",p.fatherName,reg);field('Class / Exam subject','Class '+p.className+(p.subject?' / '+p.subject:''),reg);field('School',p.schoolName,reg);
   section('EXAMINATION SCHEDULE & VENUE',reg);field('Exam date & time',time(settings.examDate),reg);field('Reporting time',time(settings.reportingTime),reg);field('Examination centre',[row.centre?.name,row.centre?.address].filter(Boolean).join('\n')||'Not assigned',reg);
   section('IMPORTANT INSTRUCTIONS',reg);
   examInstructions.forEach((text,i)=>{doc.fontSize(8);const h=doc.heightOfString(text,{width:488})+7;room(h,reg);doc.fillColor('#7F6530').text(String(i+1)+'.',46,y,{width:16});doc.fillColor('#35475D').text(text,64,y,{width:483});y+=h;});
   room(58,reg);y+=20;doc.strokeColor('#9CA9B9').moveTo(48,y).lineTo(220,y).stroke().moveTo(350,y).lineTo(540,y).stroke();doc.fillColor('#65748A').fontSize(9).text('Student signature',48,y+7,{width:172,align:'center'}).text('Invigilator / verification signature',350,y+7,{width:190,align:'center'});
  });
  const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.fillColor('#687A90').fontSize(8).text('BKG CLASSES  |  Help: 9203171375  |  Page '+(i+1)+' of '+pages.count,40,788,{width:515,align:'center',lineBreak:false});}
  doc.end();
 });
}
