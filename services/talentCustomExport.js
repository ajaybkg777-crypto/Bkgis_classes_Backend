import {fileURLToPath} from 'node:url';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {exportFields} from './talentExportFields.js';
import {registrationFee} from '../config/talentFee.js';
import {fail} from '../middleware/auth.js';
export {exportFields};
export function selectedFields(value){
  if(typeof value!=='string'||value.length>1000)throw fail(400,'INVALID_FIELDS','Choose report fields');
  const keys=value.split(',');
  if(!keys.length||new Set(keys).size!==keys.length||keys.some(k=>!exportFields.some(([id])=>id===k)))throw fail(400,'INVALID_FIELDS','Choose valid report fields');
  return keys.map(key=>exportFields.find(([id])=>id===key));
}
function value(reg,key,index){
  const special={serial:reg.registrationSequence??index+1,registrationId:reg.registrationId,fee:registrationFee(reg)/100,registrationStatus:reg.registrationStatus,paymentStatus:reg.paymentStatus,transaction:reg.currentPaymentId?.gatewayPaymentId||'',method:reg.currentPaymentId?.method||'',createdAt:reg.createdAt?new Date(reg.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':''};
  return Object.hasOwn(special,key)?special[key]:reg.profile?.[key]??'';
}
export async function customExcel(rows,fields){
  const book=new ExcelJS.Workbook();book.creator='BKG CLASSES';
  const sheet=book.addWorksheet('Selected registration data',{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=fields.map(([key,header])=>({key,header,width:key==='address'?48:28}));
  rows.forEach((reg,i)=>sheet.addRow(fields.map(([key])=>value(reg,key,i))));
  sheet.getRow(1).height=34;sheet.getRow(1).eachCell(cell=>{cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'173B63'}};cell.font={bold:true,color:{argb:'FFFFFF'}};cell.alignment={wrapText:true,vertical:'middle'};});
  sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,rows.length+1),column:fields.length}};
  fields.forEach(([key],i)=>{sheet.getColumn(i+1).alignment={wrapText:true,vertical:'top'};if(key==='fee')sheet.getColumn(i+1).numFmt='0.00';});
  sheet.eachRow((row,i)=>{if(i>1){row.height=Math.max(28,...row.values.slice(1).map(v=>Math.ceil(String(v??'').length/25)*14));}});
  return Buffer.from(await book.xlsx.writeBuffer());
}
export function customPdf(rows,fields){
  if(rows.length>1000)throw fail(413,'REPORT_TOO_LARGE','Filter PDF reports to at most 1,000 students');
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margin:44}),chunks=[];doc.on('data',c=>chunks.push(c));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));
    doc.registerFont('report',fileURLToPath(new URL('../assets/NotoSansDevanagari.ttf',import.meta.url)));
    doc.font('report');let y=0;
    function page(){if(y)doc.addPage();doc.fillColor('#173B63').fontSize(17).text('BKG CLASSES',44,40);doc.fontSize(11).text('Selected registration data',44,68);doc.fontSize(9).fillColor('#617185').text('Students: '+rows.length+' | Times in IST',44,89);y=120;}
    page();
    rows.forEach((reg,index)=>{
      if(y>620)page();doc.fillColor('#173B63').fontSize(11).text('Student '+(index+1),44,y);y+=24;
      for(const [key,label]of fields){const text=String(value(reg,key,index)||'—');doc.fontSize(10);const h=Math.max(doc.heightOfString(text,{width:315}),doc.heightOfString(label,{width:165}))+14;if(y+h>770)page();doc.fillColor('#617185').text(label,44,y,{width:165});doc.fillColor('#20344c').text(text,222,y,{width:315});y+=h;}
      doc.moveTo(44,y).lineTo(548,y).strokeColor('#dce4ee').stroke();y+=24;
    });
    if(!rows.length)doc.fontSize(11).text('No registrations match these filters.',44,y);doc.end();
  });
}
