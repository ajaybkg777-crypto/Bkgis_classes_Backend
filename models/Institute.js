import mongoose from 'mongoose';
const id = mongoose.Schema.Types.ObjectId;
const options = { timestamps: true, strict: 'throw' };
function model(name, fields, indexes = []) {
  const schema = new mongoose.Schema(fields, options);
  indexes.forEach(index => schema.index(index));
  return mongoose.model(name, schema);
}
const name = { type: String, required: true, trim: true, maxlength: 180 };
const status = values => ({ type: String, enum: values, default: values[0], index: true });
export const Student = model('Student', {
  source: { type: String, enum: ['institute', 'talent'], default: 'institute' },
  name, email: { type: String, trim: true, lowercase: true, maxlength: 254 },
  mobile: { type: String, maxlength: 20 }, courseId: { type: id, ref: 'Course' },
  batchId: { type: id, ref: 'Batch' }, status: status(['active', 'inactive']),
}, [{ createdAt: -1 }]);
export const Course = model('Course', {
  name, description: { type: String, maxlength: 5000 },
  fees: { type: Number, min: 0, default: 0 }, duration: { type: String, maxlength: 120 },
  eligibility: { type: String, maxlength: 2000 }, active: { type: Boolean, default: true },
});
export const Teacher = model('Teacher', { name, qualification: { type: String, maxlength: 500 }, active: { type: Boolean, default: true } });
export const Batch = model('Batch', { name, courseId: { type: id, ref: 'Course' }, capacity: { type: Number, min: 1 }, status: status(['active', 'completed', 'inactive']) });
export const Admission = model('Admission', {
  studentId: { type: id, ref: 'Student', required: true }, courseId: { type: id, ref: 'Course', required: true },
  status: status(['pending', 'approved', 'rejected']),
}, [{ createdAt: -1 }]);
export const Exam = model('Exam', {
  name, date: { type: Date, required: true }, duration: { type: Number, min: 1 },
  status: status(['draft', 'upcoming', 'registration_open', 'registration_closed', 'ongoing', 'completed', 'results_published']),
}, [{ date: 1 }]);
export const ExamRegistration = model('ExamRegistration', { studentId: { type: id, ref: 'Student', required: true }, examId: { type: id, ref: 'Exam', required: true }, status: status(['registered', 'cancelled']) });
export const ExamAttempt = model('ExamAttempt', {
  studentId: { type: id, ref: 'Student', required: true }, examId: { type: id, ref: 'Exam', required: true },
  status: status(['in_progress', 'submitted', 'evaluated']), percentage: { type: Number, min: 0, max: 100 },
});
// Integer paise avoids floating-point errors. Verification records staff identity
// and time; finalized payments cannot be edited or deleted through management APIs.
export const Payment = model('Payment', {
  kind: { type: String, enum: ['institute'], default: 'institute' },
  studentId: { type: id, ref: 'Student', required: true },
  amountPaise: { type: Number, required: true, min: 1, max: Number.MAX_SAFE_INTEGER, validate: Number.isSafeInteger },
  status: status(['pending', 'approved', 'rejected']), verifiedAt: Date,
  verifiedBy: { type: id, ref: 'AdminUser' },
  method: { type: String, enum: ['cash', 'upi', 'bank'], required: true },
}, [{ status: 1, verifiedAt: -1 }]);
export const Notification = model('Notification', {
  title: name, message: { type: String, required: true, maxlength: 2000 },
  audience: { type: String, enum: ['staff', 'students', 'all'], required: true },
  published: { type: Boolean, default: false },
}, [{ createdAt: -1 }]);
