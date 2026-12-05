import 'dotenv/config';
import { spawn } from 'node:child_process';
const files=process.argv.slice(2);
const child = spawn(process.execPath,['--test','--test-force-exit',...(files.length?files:['tests/integration/*.test.js'])],{stdio:'inherit',env:{...process.env,TEST_MONGODB_URI:process.env.TEST_MONGODB_URI||process.env.MONGODB_URI}});
child.on('exit',code=>{process.exitCode=code??1;});
