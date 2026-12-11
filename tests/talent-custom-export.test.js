import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {selectedFields,customExcel,customPdf} from '../services/talentCustomExport.js';
test('selected export rejects arbitrary keys and excludes all unselected fields',async()=>{
 for(const input of [undefined,{},'', 'passwordHash','name,name','name,__proto__'])assert.throws(()=>selectedFields(input));
 const rows=[{registrationId:'BKG-000001',profile:{name:'=HYPERLINK("bad")',email:'excluded@example.test'},amountPaise:100}];
 const book=new ExcelJS.Workbook();await book.xlsx.load(await customExcel(rows,selectedFields('name,registrationId')));
 assert.equal(book.worksheets.length,1);const sheet=book.worksheets[0];assert.equal(sheet.columnCount,2);
 assert.equal(sheet.getCell('A1').value,'Student name');assert.equal(sheet.getCell('A2').value,rows[0].profile.name);assert.equal(sheet.getCell('A2').type,ExcelJS.ValueType.String);
 assert.ok(Number.isFinite(sheet.getRow(2).height));assert.equal(sheet.getCell('B2').value,'BKG-000001');
 const pdf=await customPdf(rows,selectedFields('registrationId'));assert.equal(pdf.subarray(0,4).toString(),'%PDF');
 const largePdf=await customPdf(Array(1001).fill(rows[0]),selectedFields('registrationId'));assert.equal(largePdf.subarray(0,4).toString(),'%PDF');
});
