import mongoose from 'mongoose';
export const staffRoles = ['super_admin', 'admin', 'examination_manager', 'admission_manager'];
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: staffRoles, required: true },
  active: { type: Boolean, default: true },
  tokenVersion: { type: Number, default: 0 },
}, { timestamps: true, strict: 'throw', collection: 'admin_users' });
export const AdminUser = mongoose.model('AdminUser', schema);
export function publicUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, role: user.role };
}
