import { readConfig } from './config/env.js';
import { connectDatabase, disconnectDatabase,isDatabaseReady } from './config/database.js';
import { createApp } from './app.js';
import { initializeContent } from './routes/cmsRoutes.js';
import { initializeTalent } from './routes/talentRoutes.js';
import { deliverTalentNotifications } from './services/talentNotifications.js';
import { reconcileTalentBatch } from './services/talentWorker.js';
import { migrateLegacyCollections } from './services/legacyCollections.js';
import {createStartupGate} from './services/startupGate.js';
import {initializeLoginRateStore} from './services/loginRateStore.js';
const config = readConfig();
let initialized=false,stopping=false,connecting=false,retryTimer;
const ready=()=>initialized&&isDatabaseReady();
const startup=createStartupGate();
const server=createApp({...config,databaseReady:ready,waitForInitialization:startup.wait}).listen(config.port,config.host,()=>console.log(`BKG API listening at http://${config.host}:${config.port}; database initialization pending`));
server.on('error',()=>{console.error('API listener failed. Check the configured port and host.');process.exitCode=1;shutdown();});
async function initialize(){
  if(connecting||stopping||initialized)return;connecting=true;
  try{await connectDatabase(config.mongoUri);await migrateLegacyCollections();await initializeLoginRateStore();await initializeContent();await initializeTalent();initialized=true;startup.open();console.log('MongoDB connected; institute and Talent Search APIs ready.');}
  catch(error){console.error('Database initialization deferred ('+(error.code||error.name)+'). TLS verification remains enabled; retrying in 30 seconds.');await disconnectDatabase();if(!stopping){retryTimer=setTimeout(initialize,30000);retryTimer.unref();}}
  finally{connecting=false;}
}
initialize();
  let delivering=false;
  const notify=async()=>{if(delivering||!ready())return;delivering=true;try{await deliverTalentNotifications(config.talent);}catch{console.error('Talent notification worker failed; pending deliveries retained');}finally{delivering=false;}};
  const deliveryTimer=setInterval(notify,15000);deliveryTimer.unref();
  let reconciling=false;const reconcile=async()=>{if(reconciling||!ready())return;reconciling=true;try{await reconcileTalentBatch(config.talent);}catch{console.error('Talent reconciliation worker failed');}finally{reconciling=false;}};
  const reconciliationTimer=setInterval(reconcile,60000);reconciliationTimer.unref();
  function shutdown(){if(stopping)return;stopping=true;clearTimeout(retryTimer);clearInterval(deliveryTimer);clearInterval(reconciliationTimer);server.close(async()=>{await disconnectDatabase();process.exit(process.exitCode||0);});}
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
