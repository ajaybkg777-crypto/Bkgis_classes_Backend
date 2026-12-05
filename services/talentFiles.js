import sharp from 'sharp';
import { randomBytes,randomUUID,createCipheriv,createDecipheriv } from 'node:crypto';
import { mkdir,readFile,writeFile,unlink } from 'node:fs/promises';
import { fail } from '../middleware/auth.js';
import { pathToFileURL } from 'node:url';
import { privateTalentDir } from '../config/storage.js';
const root=pathToFileURL(privateTalentDir+'/');
function keyOf(config){if(!/^[a-f0-9]{64}$/i.test(config.fileKey||''))throw fail(503,'FILE_STORAGE_UNAVAILABLE','Document storage is not configured');return Buffer.from(config.fileKey,'hex');}
function filePath(name){if(!/^[a-f0-9-]{36}\.bin$/.test(name))throw fail(400,'INVALID_DOCUMENT','Invalid document');return new URL(name,root);}
async function store(buffer,metadata,config){
  const key=keyOf(config),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),encoded=Buffer.concat([cipher.update(buffer),cipher.final()]);
  const diskName=randomUUID()+'.bin';await mkdir(root,{recursive:true});await writeFile(filePath(diskName),Buffer.concat([iv,cipher.getAuthTag(),encoded]),{flag:'wx',mode:0o600});
  return {...metadata,id:randomUUID(),diskName,size:buffer.length};
}
export async function saveTalentFiles(files,config,requireAdditional){
  keyOf(config);const photo=files?.photograph?.[0],extra=files?.document?.[0];
  if(!photo)throw fail(400,'PHOTOGRAPH_REQUIRED','Upload a student photograph');
  if(requireAdditional&&!extra)throw fail(400,'DOCUMENT_REQUIRED','Upload the required supporting document');
  const docs=[];
  try{
    if(photo.buffer.length>2*1024*1024)throw fail(400,'PHOTO_TOO_LARGE','Photograph must be at most 2 MB');
    let clean;try{const image=sharp(photo.buffer,{limitInputPixels:20000000,failOn:'warning'}),meta=await image.metadata();if(!['jpeg','png','webp'].includes(meta.format)||meta.pages>1||!meta.width||!meta.height)throw new Error('Unsupported image');clean=await image.rotate().resize(1000,1000,{fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();}catch{throw fail(400,'INVALID_PHOTOGRAPH','Upload a valid single-frame JPEG, PNG or WebP photograph');}
    docs.push(await store(clean,{type:'photograph',mime:'image/webp',name:'student-photograph.webp'},config));
    if(extra){
      if(extra.buffer.length>5*1024*1024)throw fail(400,'DOCUMENT_TOO_LARGE','Supporting document must be at most 5 MB');
      if(extra.buffer.subarray(0,5).toString('ascii')==='%PDF-')docs.push(await store(extra.buffer,{type:'document',mime:'application/pdf',name:'supporting-document.pdf'},config));
      else{let data;try{const image=sharp(extra.buffer,{limitInputPixels:20000000,failOn:'warning'}),meta=await image.metadata();if(!['jpeg','png','webp'].includes(meta.format)||meta.pages>1)throw new Error();data=await image.rotate().resize(2000,2000,{fit:'inside',withoutEnlargement:true}).webp({quality:90}).toBuffer();}catch{throw fail(400,'INVALID_DOCUMENT','Supporting document must be a PDF, JPEG, PNG or WebP file');}docs.push(await store(data,{type:'document',mime:'image/webp',name:'supporting-document.webp'},config));}
    }
    return docs;
  }catch(error){await removeTalentFiles(docs);throw error;}
}
export async function removeTalentFiles(docs){for(const doc of docs)await unlink(filePath(doc.diskName)).catch(error=>{if(error.code!=='ENOENT')console.error('Private document cleanup failed');});}
export async function readTalentFile(doc,config){const encoded=await readFile(filePath(doc.diskName)),decipher=createDecipheriv('aes-256-gcm',keyOf(config),encoded.subarray(0,12));decipher.setAuthTag(encoded.subarray(12,28));return Buffer.concat([decipher.update(encoded.subarray(28)),decipher.final()]);}
