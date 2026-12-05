import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import bcrypt from 'bcrypt';
import { readConfig } from '../config/env.js';
import { connectDatabase,disconnectDatabase } from '../config/database.js';
import { AdminUser } from '../models/AdminUser.js';
try{
  await connectDatabase(readConfig().mongoUri);await AdminUser.init();
  if(await AdminUser.exists({role:'super_admin'})){console.log('Existing Super Admin preserved; no accounts or passwords changed.');}
  else{
    const email='admin@bkgclasses.local',password=randomBytes(18).toString('base64url');
    if(await AdminUser.exists({email}))throw new Error('Account email already exists');
    await writeFile(new URL('../../.admin-credentials.txt',import.meta.url),`Admin URL: http://127.0.0.1:5174/login\nEmail: ${email}\nPassword: ${password}\n`,{flag:'wx',mode:0o600});
    await AdminUser.create({name:'BKG Administrator',email,role:'super_admin',passwordHash:await bcrypt.hash(password,12)});
    console.log('Super Admin created. Login details saved in the ignored local file .admin-credentials.txt; credentials were not printed.');
  }
}catch(error){console.error('Admin provisioning failed ('+(error.code||error.name)+'). No credentials were logged.');process.exitCode=1;}
finally{await disconnectDatabase();}
