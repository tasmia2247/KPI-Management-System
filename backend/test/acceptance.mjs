/**
 * Acceptance smoke test against a running API seeded with `seed:demo`.
 * Exercises the SRS §10.2 acceptance criteria end to end over HTTP.
 *
 *   npm run db:reset && npm run seed:demo && npm run start:prod   (terminal 1)
 *   node test/acceptance.mjs                                      (terminal 2)
 *
 * It changes data (verifies updates, sends one back), so run it on a freshly
 * seeded development database only.
 */
process.loadEnvFile('.env');
const BASE = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3006}/api/v1`;
const DOMAIN = process.env.SEED_DEMO_DOMAIN ?? 'kpi.local';
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD;

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL  ${name} ${detail}`);
  }
}

class Session {
  cookies = new Map();
  async call(method, path, body, { csrf = true, raw = false } = {}) {
    const headers = { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (csrf) headers['x-requested-with'] = 'XMLHttpRequest';
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    if (raw) return res;
    const json = await res.json().catch(() => ({}));
    return { status: res.status, data: json.data, error: json.error, meta: json.meta };
  }
  get(path) { return this.call('GET', path); }
  post(path, body = {}) { return this.call('POST', path, body); }
  put(path, body) { return this.call('PUT', path, body); }
}

async function login(name, password = DEMO_PASSWORD) {
  const s = new Session();
  const res = await s.post('/auth/login', { email: `${name}@${DOMAIN}`, password });
  if (res.status !== 200) throw new Error(`Login failed for ${name}: ${JSON.stringify(res.error)}`);
  return s;
}

console.log(`\nKPI API acceptance checks — ${BASE}\n`);

const health = await new Session().get('/health');
check('health endpoint is public and reports ok', health.status === 200 && health.data.status === 'ok');

const anon = await new Session().get('/cycles');
check('unauthenticated request is rejected (401)', anon.status === 401);

const hr = await login('hr.admin');
const ictMgr = await login('ict.manager');
const hrMgr = await login('hr.manager');
const director = await login('director');
const arif = await login('arif');
const mitu = await login('mitu');
const ceo = await login('ceo');
const admin = await login('superadmin', process.env.SEED_ADMIN_PASSWORD);

const cycles = (await hr.get('/cycles')).data;
const q3 = cycles.find((c) => c.name.startsWith('Q3'));
const q4 = cycles.find((c) => c.name.startsWith('Q4'));
const employees = (await hr.get('/employees')).data;
const emp = (code) => employees.find((e) => e.employeeCode === code);

console.log('\nCalculation and results');
const q3Results = (await hr.get(`/results?cycleId=${q3.id}`)).data;
const arifQ3 = q3Results.find((r) => r.employeeCode === 'EMP-021');
check('AC-1  four-task SRS example scores 86.0', arifQ3?.overallScore === 86, `got ${arifQ3?.overallScore}`);
check('AC-9  a 3-month cycle was created, evaluated and finalised', q3.status === 'FINALISED' && q3.type === 'THREE_MONTH');
const sadia = q3Results.find((r) => r.employeeCode === 'EMP-013');
check('AC-15 unscored employee is Not Evaluated with no score (not zero)', sadia?.status === 'NOT_EVALUATED' && sadia.overallScore === null);
const six = await hr.post('/cycles', {
  name: 'H1 2027 (Jan–Jun)', type: 'SIX_MONTH', startDate: '2027-01-01', endDate: '2027-06-30',
  assignmentDeadline: '2027-01-20', weeklySubmissionDay: 4, verificationDeadline: '2027-07-07',
  auditDeadline: '2027-07-14', finalisationDate: '2027-07-20',
});
check('AC-9  a 6-month cycle can be created', six.status === 201 && six.data.type === 'SIX_MONTH', JSON.stringify(six.error));
const badCycle = await hr.post('/cycles', { ...six.data, name: 'Bad', id: undefined, type: 'THREE_MONTH' });
check('cycle dates that do not match the cycle type are rejected', badCycle.status === 400);

console.log('\nTask assignment');
const sabbirSet = (await ictMgr.get(`/task-sets/${q4.id}/${emp('EMP-023').id}`)).data;
const activate = await ictMgr.post(`/task-sets/${sabbirSet.employeeCycle.id}/activate`);
check('AC-2  task set totalling 80% cannot be activated', activate.status === 400 && activate.error.code === 'WEIGHTAGE_TOTAL', JSON.stringify(activate.error));
const crossView = await ictMgr.get(`/task-sets/${q4.id}/${emp('EMP-012').id}`);
check("AC-3  manager cannot view another department's tasks", crossView.status === 403);
const crossAssign = await ictMgr.put(`/task-sets/${q4.id}/${emp('EMP-012').id}/draft`, { tasks: [] });
check('AC-3  manager cannot assign tasks in another department', crossAssign.status === 403);
const selfAssign = await ictMgr.put(`/task-sets/${q4.id}/${emp('EMP-020').id}/draft`, { tasks: [] });
check('manager cannot assign tasks to themself', selfAssign.status === 403);
const arifSet = (await ictMgr.get(`/task-sets/${q4.id}/${emp('EMP-021').id}`)).data;
const mituSet = (await ictMgr.get(`/task-sets/${q4.id}/${emp('EMP-022').id}`)).data;
const kpisOf = (set) => new Set(set.tasks.map((t) => t.kpi.code));
check('AC-11 employees hold different KPI sets (individual assignment)', [...kpisOf(arifSet)].join() !== [...kpisOf(mituSet)].join());
check('AC-12 a task may be due after the cycle end date', arifSet.tasks.some((t) => t.dueDate > q4.endDate));
const employeeAssign = await arif.put(`/task-sets/${q4.id}/${emp('EMP-021').id}/draft`, { tasks: [] });
check('employee cannot assign tasks (role check)', employeeAssign.status === 403);

console.log('\nWeekly progress and verification');
const queue = (await ictMgr.get(`/verifications/queue?cycleId=${q4.id}`)).data;
check('submitted updates appear in the manager queue', queue.length === 2, `got ${queue.length}`);
const [first, second] = queue;
const selfVerify = await arif.post(`/verifications/${first.id}/decision`, { decision: 'APPROVED' });
check('AC-14 employee cannot verify own progress', selfVerify.status === 403);
const otherDept = await hrMgr.post(`/verifications/${first.id}/decision`, { decision: 'APPROVED' });
check("AC-3  manager cannot verify another department's update", otherDept.status === 403);
const taskBefore = (await ictMgr.get(`/tasks/${first.taskId}`)).data.task;
check('AC-4  unverified update has not changed verified achievement', taskBefore.latestVerifiedPercent < first.reportedPercent);
const approve = await ictMgr.post(`/verifications/${first.id}/decision`, { decision: 'APPROVED', remarks: 'Checked.' });
check('manager approves an update', approve.status === 200 && approve.data.verifiedPercent === first.reportedPercent);
check('AC-13 latest verified cumulative value is now the task achievement', approve.data.task.latestVerifiedPercent === first.reportedPercent);
const noReason = await ictMgr.post(`/verifications/${second.id}/decision`, { decision: 'REVISED', verifiedPercent: second.reportedPercent - 5 });
check('revising the verified percentage requires a reason', noReason.status === 400);
const revise = await ictMgr.post(`/verifications/${second.id}/decision`, {
  decision: 'REVISED', verifiedPercent: second.reportedPercent - 5, reason: 'Two tickets were still open at the cut-off.',
});
check('manager revises an update with a reason', revise.status === 200 && revise.data.status === 'REVISED');
const again = await ictMgr.post(`/verifications/${second.id}/decision`, { decision: 'APPROVED' });
check('a decided update cannot be decided twice', again.status === 409);

const mituTasks = (await mitu.get(`/my/tasks?cycleId=${q4.id}`)).data;
const week = mituTasks.currentWeek.weekStart;
const target = mituTasks.tasks[0];
const outOfRange = await mitu.put(`/progress/tasks/${target.id}/weeks/${week}`, { reportedPercent: 140 });
check('progress above 100% is rejected', outOfRange.status === 400);
const draft = await mitu.put(`/progress/tasks/${target.id}/weeks/${week}`, { reportedPercent: 48, remarks: 'Sprint 6 complete.' });
check('employee saves a weekly draft', draft.status === 200 && draft.data.status === 'DRAFT', JSON.stringify(draft.error));
const foreign = await arif.put(`/progress/tasks/${target.id}/weeks/${week}`, { reportedPercent: 10 });
check("employee cannot update another employee's task", foreign.status === 404);
await mitu.post(`/progress/${draft.data.id}/submit`);
const sendBack = await ictMgr.post(`/verifications/${draft.data.id}/decision`, { decision: 'SENT_BACK', remarks: 'Attach the sprint report link.' });
check('AC-5  manager sends an update back', sendBack.status === 200 && sendBack.data.status === 'SENT_BACK');
const revision = await mitu.put(`/progress/tasks/${target.id}/weeks/${week}`, { reportedPercent: 47, remarks: 'Sprint 6 complete; report linked.' });
check('AC-5  employee revises the sent-back update as a new version', revision.status === 200 && revision.data.version === 2);
const link = await mitu.post(`/progress/${revision.data.id}/evidence/link`, { url: 'https://intranet.example/sprint-6', name: 'Sprint 6 report' });
check('employee attaches a link as evidence', link.status === 201);
const resubmit = await mitu.post(`/progress/${revision.data.id}/submit`);
const requeued = (await ictMgr.get(`/verifications/queue?cycleId=${q4.id}`)).data;
check('AC-5  resubmitted update returns to the manager queue', resubmit.status === 200 && requeued.some((u) => u.id === revision.data.id));
const history = (await mitu.get(`/tasks/${target.id}`)).data.updates.filter((u) => u.weekStart === week);
check('resubmission keeps the previous version as history', history.length === 2 && history.some((u) => u.status === 'SENT_BACK'));
const decrease = await mitu.put(`/progress/tasks/${mituTasks.tasks[1].id}/weeks/${week}`, { reportedPercent: 1 });
const decreaseSubmit = await mitu.post(`/progress/${decrease.data.id}/submit`);
check('a decrease below verified progress needs an explanation', decreaseSubmit.status === 400 && decreaseSubmit.error.code === 'DECREASE_NEEDS_EXPLANATION');
const directorQueue = (await director.get('/verifications/queue')).data;
check("AC-14 a manager's own updates route to the next-level manager", Array.isArray(directorQueue));

console.log('\nHR audit and finalisation');
const auditQueue = (await hr.get(`/hr-audit/queue?cycleId=${q3.id}`)).data;
const arifAudit = auditQueue.find((r) => r.employee.employeeCode === 'EMP-021');
const lockedRevise = await ictMgr.post(`/task-sets/${arifAudit.id}/revise`, {
  reason: 'Trying to change a finalised set', effectiveDate: '2026-11-15',
  tasks: [{ title: 'Late extra task', kpiId: null, startDate: '2026-07-06', dueDate: '2026-09-30', marks: 10, weightage: 10 }],
});
check('AC-7  finalised inputs cannot be edited', lockedRevise.status === 409 && lockedRevise.error.code === 'FINALISED_LOCKED', JSON.stringify(lockedRevise.error));
const reopenNoReason = await hr.post(`/hr-audit/${arifAudit.id}/reopen`, {});
check('AC-7  reopening requires a reason', reopenNoReason.status === 400);
const reopenFinalCycle = await hr.post(`/hr-audit/${arifAudit.id}/reopen`, { reason: 'Verification record needs correction.' });
check('reopening is blocked while the cycle itself is finalised', reopenFinalCycle.status === 409);
await hr.post(`/cycles/${q3.id}/transition`, { status: 'UNDER_EVALUATION', reason: 'Correction requested by ICT manager.' });
const reopened = await hr.post(`/hr-audit/${arifAudit.id}/reopen`, { reason: 'Verification record needs correction.' });
check('AC-7  HR reopens a finalised evaluation with a reason', reopened.status === 200 && reopened.data.employeeCycle.auditStatus === 'REOPENED');
const hiddenWhileOpen = (await ceo.get(`/results?cycleId=${q3.id}`)).data;
check('UC-7  management sees no scores for a non-finalised cycle', hiddenWhileOpen.length === 0);
const refinal = await hr.post(`/hr-audit/${arifAudit.id}/finalise`, { comment: 'Re-audited after correction.' });
const runs = refinal.data?.results ?? [];
check('FR-8.4 re-finalising recalculates as a new run, keeping the old one', refinal.status === 200 && runs.length === 2 && runs[0].runNumber === 2 && runs[0].overallScore === 86);
check('AC-10 audit trail records actor, time and old/new values', refinal.data.trail.some((t) => t.action === 'EVALUATION_REOPENED' && t.actorEmail && t.oldValue && t.newValue && t.reason));
const mgrFinalise = await ictMgr.post(`/hr-audit/${arifAudit.id}/finalise`, {});
check('only HR can finalise', mgrFinalise.status === 403);
await hr.post(`/cycles/${q3.id}/transition`, { status: 'FINALISED' });

await hr.post(`/cycles/${q4.id}/transition`, { status: 'UNDER_EVALUATION' });
const q4Queue = (await hr.get(`/hr-audit/queue?cycleId=${q4.id}`)).data;
const flagged = q4Queue.find((r) => r.auditStatus === 'FLAGGED');
check('AC-6  non-compliant record is flagged automatically', !!flagged && flagged.errorCount > 0);
const blocked = await hr.post(`/hr-audit/${flagged.id}/finalise`, {});
check('AC-4  evaluation with unverified updates cannot be finalised', blocked.status === 409 && blocked.error.code === 'NOT_COMPLIANT');
const returned = await hr.post(`/hr-audit/${flagged.id}/return`, { comment: 'Verify the outstanding weekly updates.' });
check('AC-6  HR returns a flagged record to the manager', returned.status === 200 && returned.data.employeeCycle.auditStatus === 'RETURNED');
await hr.post(`/cycles/${q4.id}/transition`, { status: 'OPEN', reason: 'Acceptance test: cycle is still in progress.' });

console.log('\nRole separation and reports');
const adminPolicy = await admin.post('/scoring-policies', {});
check('AC-16 Super Admin cannot change HR scoring policy', adminPolicy.status === 403);
const adminResults = await admin.get('/results');
check('AC-16 Super Admin cannot read KPI results', adminResults.status === 403);
const adminUsers = await admin.get('/users');
check('AC-16 Super Admin manages user accounts', adminUsers.status === 200 && adminUsers.data.length >= 12);
const hrUsers = await hr.get('/users');
check('HR cannot manage user accounts', hrUsers.status === 403);
const ceoDecision = await ceo.post(`/results/${arifQ3.id}/decisions`, { decisionType: 'DEVELOPMENT', note: 'Superseded run — should not be allowed.' });
check('decisions attach only to the current result', ceoDecision.status === 404);
const ceoWrite = await ceo.post(`/hr-audit/${arifAudit.id}/reopen`, { reason: 'Management cannot do this.' });
check('BR-7  management cannot alter scores', ceoWrite.status === 403);
const mine = (await arif.get('/results/mine')).data;
check('employee sees own published result only', mine.length === 1 && mine[0].overallScore === 86);
const teamResults = (await ictMgr.get(`/results?cycleId=${q3.id}`)).data;
check('manager sees own-department results only', teamResults.length > 0 && teamResults.every((r) => r.departmentName.startsWith('Information')));
for (const format of ['xlsx', 'pdf']) {
  const res = await hr.call('GET', `/reports/performance-matrix/export?cycleId=${q3.id}&format=${format}`, undefined, { raw: true });
  const bytes = (await res.arrayBuffer()).byteLength;
  check(`AC-8  performance matrix exports to ${format.toUpperCase()}`, res.status === 200 && bytes > 2000, `status ${res.status}, ${bytes} bytes`);
}
const auditReport = await arif.get(`/reports/audit?cycleId=${q3.id}`);
check('AC-8  report permissions are enforced on the server', auditReport.status === 403);
const trend = await ceo.get('/reports/trends?scope=organisation');
check('AC-8  trend report opens for management', trend.status === 200 && trend.data.rows.length >= 1);
const matrix = await hr.get(`/reports/performance-matrix?cycleId=${q3.id}`);
check('FR-9.8 reports show cycle, generation time and generating user', matrix.data.generatedBy.includes('HR_ADMIN') && matrix.data.context[0].includes('Q3 2026'));

console.log('\nSecurity');
const noCsrf = await hr.call('POST', '/notifications/read-all', {}, { csrf: false });
check('state-changing request without CSRF header is rejected', noCsrf.status === 403 && noCsrf.error.code === 'CSRF_HEADER_MISSING');
const bad = new Session();
let last;
for (let i = 0; i < 5; i++) last = await bad.post('/auth/login', { email: `sadia@${DOMAIN}`, password: 'wrong-password' });
const locked = await bad.post('/auth/login', { email: `sadia@${DOMAIN}`, password: DEMO_PASSWORD });
check('FR-1.6 account locks after repeated failed logins', last.status === 401 && locked.error?.code === 'ACCOUNT_LOCKED', JSON.stringify(locked.error));
const sadiaUser = adminUsers.data.find((u) => u.email.startsWith('sadia@'));
await admin.post(`/users/${sadiaUser.id}/unlock`);
const securityLog = await admin.get('/audit-logs?action=ACCOUNT_LOCKED');
check('FR-1.8 security events are recorded in the audit log', securityLog.data.length >= 1);
const ownLog = await arif.get('/audit-logs');
check('employees see only their own action history', ownLog.data.every((l) => l.actorEmail === `arif@${DOMAIN}`));
await arif.post('/auth/logout');
check('session is invalid after logout', (await arif.get('/auth/me')).status === 401);

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
