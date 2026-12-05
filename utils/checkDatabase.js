import mongoose from 'mongoose';
import { readConfig } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';

try {
  const config = readConfig();
  await connectDatabase(config.mongoUri);
  const result = await mongoose.connection.db.admin().ping();
  if (result.ok !== 1) throw new Error('Ping failed');
  console.log('PASS: MongoDB connection and database ping');
} catch {
  console.error('FAIL: MongoDB unavailable. Check MONGODB_URI and the local MongoDB service.');
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
