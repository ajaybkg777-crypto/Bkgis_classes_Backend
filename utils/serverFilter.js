import mongoose from 'mongoose';
// Only call for filters assembled by server code from validated scalar inputs.
// Global query sanitization stays enabled for every other query.
export function serverFilter(value) {
  if(Array.isArray(value)) return value.map(serverFilter);
  if(!value || typeof value !== 'object' || value instanceof Date || value instanceof mongoose.Types.ObjectId) return value;
  return mongoose.trusted(Object.fromEntries(Object.entries(value).map(([key,item])=>[key,serverFilter(item)])));
}
