import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { talentWorkbook,talentWorkbookBuffer,talentReceipt } from '../services/talentReports.js';
test('empty reports preserve nine sheets and zero totals; values beginning with formula markers stay text',async()=>{
  const empty=await talentWorkbook([]);const saved=new ExcelJS.Workbook();await saved.xlsx.load(await talentWorkbookBuffer(empty));assert.equal(saved.worksheets.length,9);assert.equal(saved.getWorksheet('Revenue Summary').getCell('C9').result,0);
  const record={registrationId:'BKG-TSE-00000000000000',profile:{name:'=HYPERLINK("https://example.test")',className:'6',schoolName:'School',fatherOccupation:'Teacher',fatherMobile:'9876543210'},createdAt:new Date(),registrationStatus:'FORM_SUBMITTED',paymentStatus:'PAYMENT_PENDING',amountPaise:10000};const workbook=await talentWorkbook([record]);assert.equal(workbook.getWorksheet('All Registrations').getCell('D7').type,ExcelJS.ValueType.String);assert.equal(workbook.getWorksheet('All Registrations').getCell('C7').value,record.registrationId);
  for(const name of ['School-wise Registration','Daily Registration Report','Monthly Registration Report'])assert.equal(workbook.getWorksheet(name).getCell('C7').value,1);
  assert.ok(workbook.getWorksheet('All Registrations').getCell('X7').value instanceof Date);assert.equal(workbook.getWorksheet('All Registrations').getCell('Y7').value,'Teacher');assert.equal(workbook.getWorksheet('All Registrations').getCell('Z7').value,'9876543210');
});
test('receipt supports long Hindi/English names without an unverified success receipt',async()=>{
  const base={registrationId:'BKG-TSE-00000000000000',registrationStatus:'FORM_SUBMITTED',paymentStatus:'PAYMENT_PENDING'};await assert.rejects(talentReceipt(base,{}));
  const profile={name:'परीक्षण विद्यार्थी '+'W'.repeat(150),fatherName:'परीक्षण अभिभावक '+'W'.repeat(150),className:'12',schoolName:'W'.repeat(250)};
  const receipt=await talentReceipt({...base,profile,createdAt:new Date(),registrationStatus:'REGISTRATION_CONFIRMED',paymentStatus:'PAYMENT_SUCCESS',currentPaymentId:{gatewayPaymentId:'pay_LongNameTest',method:'upi',verifiedAt:new Date()}},{schoolName:'BKG CLASSES'});assert.equal(receipt.subarray(0,4).toString(),'%PDF');const directory=new URL('../../.test-artifacts/talent/',import.meta.url);await mkdir(directory,{recursive:true});await writeFile(new URL('long-name-receipt.pdf',directory),receipt);
});

test('class-wise workbook includes and styles all nine eligible classes',async()=>{
 const workbook=await talentWorkbook([]),sheet=workbook.getWorksheet('Class-wise Report');
 assert.equal(sheet.getCell('B7').value,'4');assert.equal(sheet.getCell('B15').value,'12');assert.equal(sheet.autoFilter.to.row,15);assert.ok(sheet.getCell('B15').font);
});
test('subject exports preserve existing money columns and support paper allocation filters',async()=>{
 for(const subject of ['Biology','Mathematics','Commerce']){
 const workbook=await talentWorkbook([{registrationId:'BKG-TSE-00000000000000',profile:{name:'Synthetic Senior',className:'11',subject,schoolName:'School'},createdAt:new Date(),registrationStatus:'FORM_SUBMITTED',paymentStatus:'PAYMENT_PENDING',amountPaise:100}]);
 const sheet=workbook.getWorksheet('All Registrations');assert.equal(sheet.getCell('AE6').value,'Exam Subject');assert.equal(sheet.getCell('AE7').value,subject);assert.equal(sheet.getCell('P7').value,1);assert.equal(sheet.autoFilter.to.column,31);
 }
});
test('historical students remain in class-wise reports without making their classes eligible again',async()=>{
 const workbook=await talentWorkbook([{registrationId:'BKG-TSE-00000000000000',profile:{name:'Historical student',className:'2',schoolName:'School'},createdAt:new Date(),registrationStatus:'FORM_SUBMITTED',paymentStatus:'PAYMENT_PENDING',amountPaise:10000}]);
 const sheet=workbook.getWorksheet('Class-wise Report');assert.equal(sheet.getCell('B7').value,'2');assert.equal(sheet.getCell('C7').value.result,1);assert.equal(sheet.getCell('B8').value,'4');
});
