import {readConfig} from '../config/env.js';
import {connectDatabase,disconnectDatabase} from '../config/database.js';
import {deliverTalentNotifications} from '../services/talentNotifications.js';
import {reconcileTalentBatch} from '../services/talentWorker.js';

// One bounded pass for a hosting scheduler. Never expose this as a public URL.
try{
  const config=readConfig();
  await connectDatabase(config.mongoUri);
  await reconcileTalentBatch(config.talent);
  await deliverTalentNotifications(config.talent);
  console.log('Talent scheduled jobs completed');
}catch{
  console.error('Talent scheduled jobs failed; pending work retained. Check hosting configuration.');
  process.exitCode=1;
}finally{
  await disconnectDatabase();
}
