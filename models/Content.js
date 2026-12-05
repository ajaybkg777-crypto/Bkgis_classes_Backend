import mongoose from 'mongoose';
export const SiteContent = mongoose.model('SiteContent', new mongoose.Schema({
  section: { type: String, required: true, unique: true },
  values: { type: mongoose.Schema.Types.Mixed, required: true },
  version: { type: Number, default: 1 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser' },
}, { timestamps: true }));
export const AuditLog = mongoose.model('AuditLog', new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser' },
  action: { type: String, required: true }, resource: String, recordId: String,
  details: mongoose.Schema.Types.Mixed,
}, { timestamps: true, collection: 'audit_logs' }));
export const Enquiry = mongoose.model('Enquiry', new mongoose.Schema({
  name: { type: String, required: true, maxlength: 180 },
  mobile: { type: String, required: true, maxlength: 20 },
  email: { type: String, maxlength: 254 }, message: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: ['new', 'contacted', 'closed'], default: 'new' },
}, { timestamps: true, strict: 'throw' }));
