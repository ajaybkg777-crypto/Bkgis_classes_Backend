import PDFDocument from 'pdfkit';
import {admitCardPdf} from './admitCardPdf.js';
import { fileURLToPath } from 'node:url';
import { AdmitCard } from '../models/OfflineExam.js';
import { TalentSettings } from '../models/TalentExam.js';
import { fail } from '../middleware/auth.js';
export const istDate=value=>new Date(value).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
export const istTime=value=>value?new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'To be announced';
export const isConfirmed=reg=>reg.registrationStatus==='REGISTRATION_CONFIRMED'&&reg.paymentStatus==='PAYMENT_SUCCESS';
export async function studentAdmitCard(reg){
  if(!isConfirmed(reg))throw fail(409,'NOT_CONFIRMED','An admit card requires confirmed registration and verified payment');
  const card=await AdmitCard.findOne({registration:reg._id,published:true}).populate('centre').lean();
  if(!card||!card.centre?.active)throw fail(404,'ADMIT_NOT_PUBLISHED','Your admit card has not been published. Please check again later');
  const settings=await TalentSettings.findOne({key:'talent-search'}).lean();
  if(!settings.examDate||!settings.reportingTime)throw fail(409,'SCHEDULE_UNAVAILABLE','The examination schedule is awaiting publication');
  return offlinePdf('Admit card',[{...card,registration:reg}],settings);
}
export function offlinePdf(kind,rows,settings){
  if(kind==='Admit card')return admitCardPdf(rows,settings);
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margin:44,bufferPages:true}),chunks=[];
    doc.on('data',part=>chunks.push(part));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
    doc.font(fileURLToPath(new URL('../assets/NotoSansDevanagari.ttf',import.meta.url)));
    let y=44;
    function header(){
      doc.rect(0,0,596,116).fill('#173B63');doc.fillColor('white').fontSize(17).text(settings.schoolName||'BKG CLASSES',44,26,{width:507,height:48,ellipsis:true});
      doc.fontSize(12).text('BKG TALENT SEARCH - '+kind.toUpperCase(),44,82,{width:507});y=140;
    }
    function space(height){if(y+height>745){doc.addPage();header();}}
    function line(label,value){
      doc.fontSize(10);const lines=[];
      for(const paragraph of String(value??'Not assigned').split('\n')){
        let current='';for(const word of paragraph.split(/\s+/)){const candidate=current?current+' '+word:word;if(current&&doc.widthOfString(candidate)>335){lines.push(current);current='';}if(doc.widthOfString(word)>335){for(const character of word){if(current&&doc.widthOfString(current+character)>335){lines.push(current);current='';}current+=character;}}else current=current?current+' '+word:word;}lines.push(current);
      }
      lines.forEach((text,index)=>{space(18);doc.fontSize(10);if(index===0)doc.fillColor('#607087').text(label,44,y,{width:150});doc.fillColor('#173B63').text(text||' ',205,y,{width:340,lineBreak:false});y+=16;});y+=12;
    }
    header();
    if(!rows.length){doc.fillColor('#173B63').fontSize(12).text('No confirmed students match these filters.',44,y);}
    rows.forEach((row,index)=>{
      if(kind==='Admit card'&&index){doc.addPage();header();}
      const reg=row.registration;
      if(kind!=='Admit card'){space(reg.profile.subject?166:138);doc.fillColor('#173B63').fontSize(12).text((index+1)+'. '+reg.profile.name,44,y,{width:507});y=doc.y+8;}
      line('Registration ID',reg.registrationId);line('Roll number',row.rollNumber);
      if(kind==='Admit card'){
        line('Student',reg.profile.name);line("Father's name",reg.profile.fatherName);line('Class / School','Class '+reg.profile.className+' / '+reg.profile.schoolName);
        if(reg.profile.subject)line('Exam subject',reg.profile.subject);
        line('Examination mode','OFFLINE at the designated examination centre');
        line('Examination centre',row.centre?.name+'\n'+row.centre?.address);line('Exam date and time',istTime(settings.examDate));line('Reporting time',istTime(settings.reportingTime));
        line('Instructions',settings.instructions||'Follow the instructions published by BKG CLASSES.');
        line('Student signature','____________________________');line('Invigilator signature','____________________________');
      }else{
        line('Class / Centre','Class '+reg.profile.className+' / '+(row.centre?.name||'Not assigned'));
        if(reg.profile.subject)line('Exam subject',reg.profile.subject);
        line('Attendance / Signature',(row.attendance?.status||'NOT_MARKED')+' / ____________________________');y+=12;
      }
    });
    const pages=doc.bufferedPageRange();for(let i=0;i<pages.count;i++){doc.switchToPage(i);doc.fillColor('#607087').fontSize(8).text('Offline examination | '+kind+' | Page '+(i+1)+' of '+pages.count,44,778,{width:507,align:'center'});}doc.end();
  });
}
