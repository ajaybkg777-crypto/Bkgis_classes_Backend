// Snapshot of the admin response contract, kept here so API integration tests run independently.
const metricKeys = ['students', 'admissions', 'courses', 'teachers', 'batches', 'examRegistrations', 'upcomingExams', 'completedExams', 'feesCollected', 'pendingPayments'];
const chartKeys = { registrations: ['students', 'admissions'], courseDistribution: ['students'], performance: ['percentage'], feeCollection: ['amount'] };
const roles = ['super_admin', 'admin', 'examination_manager', 'admission_manager'];
const text = value => typeof value === 'string' && value.trim().length > 0;
export function validateSession(data) {
  if (!text(data?.user?.id) || !text(data.user.name) || !roles.includes(data.user.role) || !text(data.csrfToken)) throw new Error('Invalid session response');
  return data;
}
export function validateDashboard(data) {
  if (!data || metricKeys.some(key => !Number.isFinite(data.totals?.[key]) || data.totals[key] < 0 || (key !== 'feesCollected' && !Number.isInteger(data.totals[key])))) throw new Error('Invalid dashboard totals');
  for (const [key, fields] of Object.entries(chartKeys)) {
    if (!Array.isArray(data.charts?.[key]) || data.charts[key].some(row => !text(row?.label) || fields.some(field => !Number.isFinite(row[field]) || row[field] < 0 || (field === 'percentage' && row[field] > 100)))) throw new Error('Invalid dashboard chart');
  }
  for (const key of ['students', 'admissions', 'exams', 'payments', 'notifications']) {
    const rows = data.recent?.[key];
    if (!Array.isArray(rows) || rows.some(row => !text(row?.id) || !text(row.title) || typeof row.detail !== 'string' || typeof row.date !== 'string' || !Number.isFinite(Date.parse(row.date))) || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Invalid dashboard activity');
  }
  return data;
}
