import ExcelJS from 'exceljs';
import { registrationFee } from '../config/talentFee.js';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TALENT_CLASSES } from '../models/TalentExam.js';
const navy='173B63',gold='BD943A',light='EEF3F8';
const localDate=value=>value?new Date(new Date(value).getTime()+330*60000):null;
export const exportHeaders=['Serial Number','Registration ID','Student Name',"Father's Name","Mother's Name",'Class','School Name','Board','Mobile Number','Parent Mobile Number','Email','District','Registration Date (IST)','Registration Status','Payment Amount (INR)','Payment Method','Transaction ID','Payment Status','Payment Date (IST)','Gross Collected (INR)','Refunded Amount (INR)','Net Revenue (INR)'];
function rowValues(reg,index){const p=reg.profile,payment=reg.currentPaymentId;return[reg.registrationSequence??index+1,reg.numberAfterPayment&&!reg.registrationSequence?'':reg.registrationId,p.name,p.fatherName,p.motherName,p.className,p.schoolName,p.board,p.mobile,p.parentMobile,p.email,p.district,localDate(reg.createdAt),reg.registrationStatus,registrationFee(reg)/100,payment?.method||'',payment?.gatewayPaymentId||'',reg.paymentStatus,localDate(payment?.paidAt||payment?.gatewayCreatedAt||payment?.verifiedAt),(reg.grossPaise||0)/100,(reg.refundedPaise||0)/100,(reg.netPaise||0)/100];}
function makeSheet(workbook,name,headers){
  const sheet=workbook.addWorksheet(name,{views:[{showGridLines:false,state:'frozen',ySplit:6,xSplit:3}],pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,margins:{left:.25,right:.25,top:.25,bottom:.25,header:.1,footer:.1},printTitlesRow:'1:6'}});
  sheet.getColumn(1).width=2;
  sheet.getCell('B2').value='BKG Talent Search Examination';sheet.getCell('B2').font={name:'Helvetica Neue',size:14,bold:true,color:{argb:navy}};
  sheet.getRow(2).height=24;sheet.getRow(3).height=18;
  sheet.getCell('B3').value=name;sheet.getCell('B3').font={name:'Helvetica Neue',size:10};sheet.getCell('B5').value='Source: MongoDB registration and verified payment records. Times in IST.';
  sheet.getCell('B5').font={name:'Helvetica Neue',size:10,italic:true,color:{argb:'5E6D80'}};
  for(let col=2;col<=headers.length+1;col++){sheet.getCell(2,col).border={bottom:{style:'thin',color:{argb:gold}}};const cell=sheet.getCell(6,col);cell.value=headers[col-2];cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:navy}};cell.font={name:'Helvetica Neue',size:10,bold:true,color:{argb:'FFFFFF'}};cell.alignment={horizontal:'center',vertical:'middle',wrapText:true};sheet.getColumn(col).width=col===2?12:col===8?40:col===12?34:26;}
  sheet.getRow(6).height=30;sheet.autoFilter={from:{row:6,column:2},to:{row:6,column:headers.length+1}};sheet.properties.defaultRowHeight=14;
  return sheet;
}
function styleData(sheet,start,end,lastColumn){for(let row=start;row<=end;row++){let lines=1;for(let col=2;col<=lastColumn;col++){const cell=sheet.getCell(row,col),numeric=typeof cell.value==='number'||cell.value instanceof Date||!!cell.value?.formula;cell.font={name:'Helvetica Neue',size:10,color:{argb:'25374D'}};cell.alignment={vertical:'middle',horizontal:numeric?'right':'left',indent:1,wrapText:true};if(row%2===0)cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'F5F8FC'}};const visible=cell.value instanceof Date?'03-Dec-2026 12:30':cell.value?.formula?String(cell.result??''):String(cell.value??'');const capacity=Math.max(8,Math.floor((sheet.getColumn(col).width||26)*1.05)-2);lines=Math.max(lines,...visible.split('\n').map(part=>Math.ceil(part.length/capacity)));}sheet.getRow(row).height=Math.max(14,lines*14);}}
export async function talentWorkbook(registrations,generatedAt=new Date()){
  const workbook=new ExcelJS.Workbook();workbook.creator='BKG CLASSES';workbook.created=generatedAt;workbook.modified=generatedAt;workbook.calcProperties={fullCalcOnLoad:true,calcMode:'autoNoTable',iterate:true,iterateCount:100,iterateDelta:.001};
  const categories=[['All Registrations',()=>true],['Successful Payments',r=>r.paymentStatus==='PAYMENT_SUCCESS'],['Pending Payments',r=>r.paymentStatus==='PAYMENT_PENDING'],['Failed Payments',r=>r.paymentStatus==='PAYMENT_FAILED']];
  for(const[name,include]of categories){const sheet=makeSheet(workbook,name,exportHeaders),rows=registrations.filter(include);rows.forEach((reg,index)=>rowValues(reg,index).forEach((value,col)=>{sheet.getCell(index+7,col+2).value=value;}));const end=rows.length+6;styleData(sheet,7,end,23);for(const col of [14,20])sheet.getColumn(col).numFmt='dd-mmm-yyyy hh:mm';for(const col of [16,21,22,23])sheet.getColumn(col).numFmt='"₹" #,##0.00';for(const col of [10,11])sheet.getColumn(col).numFmt='@';sheet.autoFilter={from:{row:6,column:2},to:{row:Math.max(6,end),column:23}};}
  const end=Math.max(7,registrations.length+6),range=col=>`'All Registrations'!$${col}$7:$${col}$${end}`;
  const classes=makeSheet(workbook,'Class-wise Report',['Class','Registrations','Confirmed','Pending Payments','Failed Payments','Refunded Payments','Net Revenue (INR)']);
  const reportClasses=[...new Set([...TALENT_CLASSES,...registrations.map(reg=>reg.profile.className)])].sort((a,b)=>Number(a)-Number(b));
  reportClasses.forEach((className,index)=>{const row=index+7;classes.getCell(row,2).value=className;classes.getCell(row,3).value={formula:`COUNTIFS(${range('G')},B${row})`,result:registrations.filter(r=>r.profile.className===className).length};for(const[col,status]of [[4,'REGISTRATION_CONFIRMED'],[5,'PAYMENT_PENDING'],[6,'PAYMENT_FAILED'],[7,'PAYMENT_REFUNDED']])classes.getCell(row,col).value={formula:`COUNTIFS(${range('G')},B${row},${range(col===4?'O':'S')},"${status}")`,result:registrations.filter(r=>r.profile.className===className&&(col===4?r.registrationStatus:r.paymentStatus)===status).length};classes.getCell(row,8).value={formula:`SUMIFS(${range('W')},${range('G')},B${row})`,result:registrations.filter(r=>r.profile.className===className).reduce((n,r)=>n+(r.netPaise||0)/100,0)};});styleData(classes,7,6+reportClasses.length,8);classes.autoFilter={from:{row:6,column:2},to:{row:6+reportClasses.length,column:8}};classes.getColumn(8).numFmt='"₹" #,##0.00';
  const summary=makeSheet(workbook,'Revenue Summary',['Metric','Value']);summary.getColumn(2).width=42;summary.getColumn(3).width=26;summary.getCell('B5').value='Database snapshot generated '+generatedAt.toISOString()+'. Revenue is gross captured less refunds.';
  const gross=registrations.reduce((n,r)=>n+(r.grossPaise||0)/100,0),refund=registrations.reduce((n,r)=>n+(r.refundedPaise||0)/100,0);
  const metrics=[['Gross collected (INR)',`SUM(${range('U')})`,gross],['Refunds (INR)',`SUM(${range('V')})`,refund],['Net revenue (INR)','C7-C8',gross-refund],['Total registrations',`COUNTA(${range('C')})`,registrations.length],['Confirmed registrations',`COUNTIFS(${range('O')},"REGISTRATION_CONFIRMED")`,registrations.filter(r=>r.registrationStatus==='REGISTRATION_CONFIRMED').length],['Pending payments',`COUNTIFS(${range('S')},"PAYMENT_PENDING")`,registrations.filter(r=>r.paymentStatus==='PAYMENT_PENDING').length],['Failed payments',`COUNTIFS(${range('S')},"PAYMENT_FAILED")`,registrations.filter(r=>r.paymentStatus==='PAYMENT_FAILED').length],['Refunded registrations',`COUNTIFS(${range('S')},"PAYMENT_REFUNDED")`,registrations.filter(r=>r.paymentStatus==='PAYMENT_REFUNDED').length]];
  metrics.forEach(([label,formula,result],i)=>{summary.getCell(i+7,2).value=label;summary.getCell(i+7,3).value={formula,result};});styleData(summary,7,14,3);for(let row=7;row<=9;row++)summary.getCell(row,3).numFmt='"₹" #,##0.00';summary.getRow(9).font={name:'Helvetica Neue',size:10,bold:true};
  for(const [name,key]of [
    ['School-wise Registration',reg=>reg.profile.schoolName],
    ['Daily Registration Report',reg=>localDate(reg.createdAt).toISOString().slice(0,10)],
    ['Monthly Registration Report',reg=>localDate(reg.createdAt).toISOString().slice(0,7)],
  ]){
    const groups=new Map();for(const reg of registrations){const label=key(reg),groupKey=name.startsWith('School')?String(reg.schoolId||label):label,entry=groups.get(groupKey)||{label,count:0,paid:0,net:0};entry.count++;entry.paid+=reg.paymentStatus==='PAYMENT_SUCCESS'?1:0;entry.net+=(reg.netPaise||0)/100;groups.set(groupKey,entry);}
    const sheet=makeSheet(workbook,name,[name.startsWith('School')?'School':'Period (IST)','Registrations','Paid students','Net revenue (INR)']);sheet.getColumn(2).width=48;
    [...groups].sort(([a],[b])=>a.localeCompare(b)).forEach(([label,entry],index)=>{[entry.label,entry.count,entry.paid,entry.net].forEach((value,col)=>{sheet.getCell(index+7,col+2).value=value;});});styleData(sheet,7,groups.size+6,5);sheet.getColumn(5).numFmt='"₹" #,##0.00';
  }
  for(const sheet of workbook.worksheets.slice(0,4)){
    sheet.getCell(6,24).value='Registration Time (IST)';sheet.getCell(6,24).style={...sheet.getCell(6,14).style};sheet.getColumn(24).width=24;
    for(let row=7;row<=sheet.rowCount;row++){const value=sheet.getCell(row,14).value;sheet.getCell(row,24).value=value;sheet.getCell(row,24).numFmt='hh:mm:ss';}
    const family=[['fatherOccupation',"Father's Occupation"],['fatherMobile',"Father's Contact"],['fatherEmail',"Father's Email"],['motherOccupation',"Mother's Occupation"],['motherMobile',"Mother's Contact"],['motherEmail',"Mother's Email"],['subject','Exam Subject']];
    const byId=new Map(registrations.map(r=>[r.registrationId,r]));
    family.forEach(([key,label],index)=>{const column=25+index;sheet.getCell(6,column).value=label;sheet.getCell(6,column).style={...sheet.getCell(6,14).style};sheet.getColumn(column).width=28;for(let row=7;row<=sheet.rowCount;row++)sheet.getCell(row,column).value=byId.get(sheet.getCell(row,3).value)?.profile[key]||'';});
    styleData(sheet,7,sheet.rowCount,31);sheet.autoFilter={from:{row:6,column:2},to:{row:Math.max(6,sheet.rowCount),column:31}};
    sheet.getColumn(14).numFmt='dd-mmm-yyyy hh:mm:ss';sheet.getColumn(20).numFmt='dd-mmm-yyyy hh:mm:ss';
  }
  return workbook;
}
export async function talentWorkbookBuffer(workbook){
  const zip=await JSZip.loadAsync(await workbook.xlsx.writeBuffer());
  // Preserve the report's cached results and explicitly save workbook calculation settings.
  const calc='<calcPr calcMode="autoNoTable" fullCalcOnLoad="1" iterate="1" iterateCount="100" iterateDelta="0.001"/>';
  let xml=await zip.file('xl/workbook.xml').async('string');xml=/<calcPr\b/.test(xml)?xml.replace(/<calcPr\b[^>]*\/>/,calc):xml.replace('</workbook>',calc+'</workbook>');zip.file('xl/workbook.xml',xml);
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
export async function talentReceipt(reg,settings){
  if(reg.registrationStatus!=='REGISTRATION_CONFIRMED'||reg.paymentStatus!=='PAYMENT_SUCCESS'||!reg.currentPaymentId?.gatewayPaymentId)throw new Error('Receipt requires a verified successful registration');
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margin:48,bufferPages:true,info:{Title:'BKG Talent Search Registration Receipt',Author:'BKG CLASSES'}}),parts=[];doc.on('data',p=>parts.push(p));doc.on('end',()=>resolve(Buffer.concat(parts)));doc.on('error',reject);
    const font=fileURLToPath(new URL('../assets/NotoSansDevanagari.ttf',import.meta.url));if(existsSync(font))doc.font(font);
    doc.rect(0,0,595.28,145).fill('#173B63');
    const logo=fileURLToPath(new URL('../assets/logo.png',import.meta.url));if(existsSync(logo)){try{doc.image(logo,48,32,{fit:[58,58]});}catch{}}
    const schoolName=settings.schoolName||'BKG CLASSES';let brandSize=18;doc.fontSize(brandSize);while(doc.heightOfString(schoolName,{width:425})>55&&brandSize>10)doc.fontSize(--brandSize);
    doc.fillColor('#FFFFFF').text(schoolName,120,34,{width:425});doc.fontSize(11).text('BKG TALENT SEARCH EXAMINATION',120,107,{width:425});
    doc.fillColor('#173B63').fontSize(22).text('Registration confirmed',48,174);doc.fillColor('#607087').fontSize(10).text('Verified registration receipt',48,211);
    doc.roundedRect(48,244,499,67,9).fill('#EEF5F0');doc.fillColor('#23623D').fontSize(11).text('PAYMENT SUCCESS',66,256);doc.fontSize(22).text('INR '+(registrationFee(reg)/100).toFixed(2),66,276);doc.fontSize(10).text(reg.registrationId,330,268,{width:200,align:'right'});
    let y=340;const p=reg.profile,payment=reg.currentPaymentId;
    const rows=[['Registration number',reg.registrationId],['Student name',p.name],["Father's name",p.fatherName],['Class',p.className],...(p.subject?[['Exam subject',p.subject]]:[]),['School name',p.schoolName],['Payment transaction ID',payment.gatewayPaymentId],['Payment method',payment.method||'Online'],['Registration date',new Date(reg.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST'],['Payment verified at',new Date(payment.paidAt||payment.verifiedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST']];
    function ensureSpace(height){if(y+height>710){doc.addPage();doc.fillColor('#173B63').fontSize(14).text('Registration receipt - '+reg.registrationId,48,48,{width:499});y=100;}}
    for(const[label,value]of rows){doc.fontSize(11);const height=Math.max(27,doc.heightOfString(String(value),{width:325})+12);ensureSpace(height);doc.fillColor('#607087').fontSize(10).text(label,48,y,{width:150});doc.fillColor('#20364F').fontSize(11).text(String(value),212,y,{width:325});y+=height;doc.moveTo(48,y-8).lineTo(547,y-8).strokeColor('#DFE6EE').lineWidth(.5).stroke();}
    const note='Your registration is confirmed. The examination will be conducted offline. Please retain your Registration ID and follow the examination instructions.';doc.fontSize(9);ensureSpace(doc.heightOfString(note,{width:499})+24);doc.fillColor('#607087').fontSize(9).text(note,48,y+16,{width:499});
    const pages=doc.bufferedPageRange();for(let page=0;page<pages.count;page++){doc.switchToPage(page);doc.fillColor('#607087').fontSize(8).text('Server-verified payment receipt. No physical signature required. Page '+(page+1)+' of '+pages.count,48,770,{width:499,align:'center'});}doc.end();
  });
}
