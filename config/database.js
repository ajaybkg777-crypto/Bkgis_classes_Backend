import mongoose from 'mongoose';

export async function connectDatabase(uri) {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    maxPoolSize: 10,
    autoIndex: process.env.NODE_ENV !== 'production',
  });
}
export async function disconnectDatabase() {
  await mongoose.disconnect();
}
export function isDatabaseReady() {
  return mongoose.connection.readyState === 1;
}
