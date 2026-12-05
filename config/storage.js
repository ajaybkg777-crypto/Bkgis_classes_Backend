import { resolve,join } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
const defaultRoot=fileURLToPath(new URL('../uploads/',import.meta.url));
export const uploadsRoot=resolve(process.env.UPLOADS_DIR||defaultRoot);
export const publicUploadsDir=join(uploadsRoot,'public');
export const publicUploadsUrl=pathToFileURL(publicUploadsDir+'/');
export const privateTalentDir=join(uploadsRoot,'private','talent');
