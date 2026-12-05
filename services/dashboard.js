import { Student, Course, Teacher, Batch, Admission, Exam, ExamRegistration, ExamAttempt, Payment, Notification } from '../models/Institute.js';
import { serverFilter } from '../utils/serverFilter.js';

const timezone = 'Asia/Kolkata';
const scope=Model=>Model===Student?{source:{$ne:'talent'}}:Model===Payment?{kind:{$ne:'talent'}}:{};
const count = (Model, query = {}) => Model.countDocuments(serverFilter({...query,...scope(Model)}));
const recent = (Model, query = {}, sort = { createdAt: -1 }) => Model.find(serverFilter({...query,...scope(Model)})).sort(sort).limit(5);
export function monthBuckets(period, now = new Date()) {
  const local = new Date(now.getTime() + 330 * 60_000);
  const year = local.getUTCFullYear(); const month = local.getUTCMonth();
  const length = period === 'year' ? month + 1 : period === '12m' ? 12 : 6;
  return Array.from({ length }, (_, i) => {
    const date = new Date(Date.UTC(year, month - length + i + 1, 1));
    return { key: date.toISOString().slice(0, 7), start: new Date(date.getTime() - 330 * 60_000), label: date.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }) };
  });
}
function monthly(Model, dateField, match, start, now, sum = 1) {
  return Model.aggregate([
    { $match: { ...match, ...scope(Model), [dateField]: { $gte: start, $lte: now } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$' + dateField, timezone } }, value: { $sum: sum } } },
  ]);
}
function activity(rows, title, detail, date = row => row.createdAt) {
  return rows.map(row => ({ id: String(row._id), title: title(row), detail: detail(row), date: date(row).toISOString() }));
}
export async function dashboardData(period, now = new Date()) {
  const buckets = monthBuckets(period, now); const start = buckets[0].start;
  const verified = { status: 'approved', verifiedAt: { $type: 'date', $lte: now }, verifiedBy: { $type: 'objectId' } };
  const upcoming = { date: { $gte: now }, status: { $in: ['upcoming', 'registration_open', 'registration_closed'] } };
  const [students, admissions, courses, teachers, batches, examRegistrations, upcomingExams, completedExams, fees, pendingPayments,
    registrationsChart, admissionsChart, feeChart, courseDistribution, performance,
    recentStudents, recentAdmissions, recentExams, recentPayments, notifications] = await Promise.all([
    count(Student, { status: 'active' }), count(Admission), count(Course, { active: true }), count(Teacher, { active: true }), count(Batch, { status: 'active' }),
    count(ExamRegistration, { status: 'registered' }), count(Exam, upcoming), count(Exam, { status: { $in: ['completed', 'results_published'] } }),
    Payment.aggregate([{ $match: verified }, { $group: { _id: null, amount: { $sum: '$amountPaise' } } }]), count(Payment, { status: 'pending' }),
    monthly(Student, 'createdAt', {}, start, now), monthly(Admission, 'createdAt', {}, start, now),
    monthly(Payment, 'verifiedAt', { status: 'approved', verifiedBy: { $type: 'objectId' } }, start, now, '$amountPaise'),
    Student.aggregate([{ $match: { status: 'active', source: { $ne: 'talent' } } }, { $group: { _id: '$courseId', students: { $sum: 1 } } },
      { $lookup: { from: Course.collection.name, localField: '_id', foreignField: '_id', as: 'course' } },
      { $project: { _id: 0, students: 1, label: { $ifNull: [{ $arrayElemAt: ['$course.name', 0] }, 'Unassigned course'] } } }, { $sort: { students: -1, label: 1 } }]),
    ExamAttempt.aggregate([{ $match: { status: 'evaluated', percentage: { $gte: 0, $lte: 100 }, updatedAt: { $gte: start, $lte: now } } },
      { $group: { _id: '$examId', percentage: { $avg: '$percentage' } } },
      { $lookup: { from: Exam.collection.name, localField: '_id', foreignField: '_id', as: 'exam' } },
      { $unwind: '$exam' }, { $sort: { 'exam.date': -1 } }, { $limit: 12 },
      { $project: { _id: 0, label: '$exam.name', percentage: { $round: ['$percentage', 2] } } }]),
    recent(Student).lean(), recent(Admission).populate('studentId', 'name').lean(), recent(Exam, upcoming, { date: 1 }).lean(),
    recent(Payment).populate('studentId', 'name').lean(), recent(Notification, { audience: { $in: ['staff', 'all'] }, published: true }).lean(),
  ]);
  const values = rows => new Map(rows.map(row => [row._id, row.value]));
  const registered = values(registrationsChart); const admitted = values(admissionsChart); const collected = values(feeChart);
  const paise = fees[0]?.amount || 0;
  if (!Number.isSafeInteger(paise) || feeChart.some(row => !Number.isSafeInteger(row.value))) throw new Error('Financial aggregate exceeds safe precision');
  return {
    totals: { students, admissions, courses, teachers, batches, examRegistrations, upcomingExams, completedExams, feesCollected: paise / 100, pendingPayments },
    charts: {
      registrations: buckets.map(({ key, label }) => ({ label, students: registered.get(key) || 0, admissions: admitted.get(key) || 0 })),
      courseDistribution, performance,
      feeCollection: buckets.map(({ key, label }) => ({ label, amount: (collected.get(key) || 0) / 100 })),
    },
    recent: {
      students: activity(recentStudents, row => row.name, row => row.status),
      admissions: activity(recentAdmissions, row => row.studentId?.name || 'Student record unavailable', row => row.status),
      exams: activity(recentExams, row => row.name, row => row.status.replaceAll('_', ' '), row => row.date),
      payments: activity(recentPayments, row => row.studentId?.name || 'Student record unavailable', row => 'INR ' + (row.amountPaise / 100).toFixed(2) + ' · ' + (row.status === 'approved' && (!row.verifiedAt || row.verifiedAt > now || !row.verifiedBy) ? 'awaiting verification' : row.status)),
      notifications: activity(notifications, row => row.title, row => row.message),
    },
  };
}
