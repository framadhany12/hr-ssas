import { Router } from 'express';
import { can, requirePerm, run } from '../lib/auth.js';
import { canDecideSql } from '../lib/leaveAccess.js';
import { wrap } from '../lib/errors.js';

export const dashboardRouter = Router();

const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);
const delta = (cur, prev) => (cur == null || prev == null || prev === 0 ? null : Math.round(((cur - prev) / prev) * 1000) / 10);

dashboardRouter.get('/', requirePerm('employee.read'), wrap(async (req, res) => {
  const showPayroll = can(req, 'payroll.read') && req.user.entitlements?.payroll;
  const out = await run(req, async (c) => {
    const q = async (sql, p = []) => (await c.query(sql, p)).rows;
    const me = [req.user.id, req.user.employeeId, req.user.roles.includes('hr_admin')];

    const headcountAt = (offsetDays) => q(
      `SELECT count(DISTINCT employee_id)::int AS n FROM employment
       WHERE start_date <= current_date - $1::int AND (end_date IS NULL OR end_date > current_date - $1::int)`, [offsetDays]);
    const [[hcNow], [hcPrev]] = await Promise.all([headcountAt(0), headcountAt(30)]);

    const att = (from, to) => q(
      `SELECT count(*) FILTER (WHERE status IN ('present','late'))::int AS ok, count(*) FILTER (WHERE status <> 'leave')::int AS total
       FROM attendance_day WHERE work_date > current_date - $1::int AND work_date <= current_date - $2::int`, [from, to]);
    const [[attNow], [attPrev]] = await Promise.all([att(30, 0), att(60, 30)]);
    const rateNow = pct(attNow.ok, attNow.total);
    const ratePrev = pct(attPrev.ok, attPrev.total);

    const [open] = await q(
      `SELECT count(*)::int AS n FROM position p WHERE p.is_active AND NOT EXISTS (
         SELECT 1 FROM employee_assignment a WHERE a.position_id = p.id AND a.tenant_id = p.tenant_id AND a.is_primary AND a.valid_to IS NULL)`);

    const leave = await q(
      `SELECT lr.id, lr.start_date, lr.end_date, lr.quantity, e.legal_name, pos.title AS position_title, lt.name AS leave_type
       FROM leave_request lr JOIN employee e ON e.id = lr.employee_id AND e.tenant_id = lr.tenant_id
       JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.tenant_id = lr.tenant_id
       LEFT JOIN employee_assignment a ON a.employee_id = e.id AND a.tenant_id = e.tenant_id AND a.is_primary AND a.valid_to IS NULL
       LEFT JOIN position pos ON pos.id = a.position_id AND pos.tenant_id = a.tenant_id
       WHERE lr.status = 'pending' AND ${canDecideSql('$1', '$2', '$3')} ORDER BY lr.created_at DESC LIMIT 5`, me);
    const [pendingLeave] = await q(`SELECT count(*)::int AS n FROM leave_request lr WHERE lr.status = 'pending' AND ${canDecideSql('$1', '$2', '$3')}`, me);

    const departments = await q(
      `SELECT COALESCE(ou.name, 'Belum ditempatkan') AS name, count(*)::int AS value
       FROM employee e LEFT JOIN employee_assignment a ON a.employee_id = e.id AND a.tenant_id = e.tenant_id AND a.is_primary AND a.valid_to IS NULL
       LEFT JOIN org_unit ou ON ou.id = a.org_unit_id AND ou.tenant_id = a.tenant_id
       WHERE e.status IN ('active','on_leave','suspended') GROUP BY 1 ORDER BY 2 DESC`);

    const lifecycle = await q(`SELECT status, count(*)::int AS value FROM employee GROUP BY status`);

    const exceptions = await q(
      `SELECT ev.id, ev.event_type, ev.occurred_at, ev.exception_reason, e.legal_name
       FROM attendance_event ev JOIN employee e ON e.id = ev.employee_id AND e.tenant_id = ev.tenant_id
       WHERE ev.review_status = 'pending' ORDER BY ev.occurred_at DESC LIMIT 4`);
    const [{ n: exceptionCount }] = await q(`SELECT count(*)::int AS n FROM attendance_event WHERE review_status = 'pending'`);

    const punches = await q(
      `SELECT ev.id, ev.event_type, ev.occurred_at, ev.verification_status, e.legal_name
       FROM attendance_event ev JOIN employee e ON e.id = ev.employee_id AND e.tenant_id = ev.tenant_id
       WHERE ev.work_date = (now() AT TIME ZONE $1)::date ORDER BY ev.occurred_at DESC LIMIT 6`, [req.user.timezone]);

    const activities = can(req, 'audit.read')
      ? await q(`SELECT id, action, summary, occurred_at FROM audit_event WHERE action NOT IN ('auth.login','payslip.view','compensation.view','payroll.run_view') ORDER BY occurred_at DESC LIMIT 5`)
      : [];

    let payroll = null;
    if (showPayroll) {
      const periods = await q(
        `SELECT p.id, p.code, p.start_date, to_char(p.start_date, 'Mon') AS label, r.id AS run_id, r.status,
                (SELECT COALESCE(sum(net),0)::text FROM payroll_result x WHERE x.run_id = r.id) AS net,
                (SELECT COALESCE(sum(gross),0)::text FROM payroll_result x WHERE x.run_id = r.id) AS gross,
                (SELECT count(*)::int FROM payroll_result x WHERE x.run_id = r.id) AS headcount
         FROM payroll_period p JOIN LATERAL (
           SELECT * FROM payroll_run r WHERE r.period_id = p.id AND r.run_type = 'regular' AND r.status <> 'void' ORDER BY run_no DESC LIMIT 1) r ON true
         WHERE p.start_date <= current_date ORDER BY p.start_date DESC LIMIT 6`);
      const latest = periods[0];
      let breakdown = [];
      let topDept = null;
      if (latest) {
        breakdown = await q(
          `SELECT CASE WHEN l.component_code = 'BASIC' THEN 'basic' WHEN l.component_type = 'earning' THEN 'allowance'
                       WHEN l.component_type = 'deduction' THEN 'deduction' WHEN l.component_type = 'employer_contribution' THEN 'employer' ELSE 'info' END AS kind,
                  sum(l.amount)::text AS amount
           FROM payroll_result_line l JOIN payroll_result x ON x.id = l.payroll_result_id AND x.tenant_id = l.tenant_id
           WHERE x.run_id = $1 GROUP BY 1`, [latest.run_id]);
        [topDept] = await q(
          `SELECT COALESCE(employee_snapshot->>'unit', 'Belum ditempatkan') AS name, sum(gross)::text AS gross
           FROM payroll_result WHERE run_id = $1 GROUP BY 1 ORDER BY sum(gross) DESC LIMIT 1`, [latest.run_id]);
      }
      payroll = {
        latest: latest ? { code: latest.code, net: latest.net, gross: latest.gross, headcount: latest.headcount, status: latest.status } : null,
        previousNet: periods[1]?.net ?? null,
        changePct: latest && periods[1] ? delta(Number(latest.net), Number(periods[1].net)) : null,
        averageGross: latest && latest.headcount ? String(Math.round(Number(latest.gross) / latest.headcount)) : null,
        history: [...periods].reverse().map((p) => ({ label: p.label, code: p.code, net: Number(p.net) })),
        breakdown, topDepartment: topDept ?? null,
      };
    }

    return {
      stats: {
        totalEmployees: { value: hcNow.n, changePct: delta(hcNow.n, hcPrev.n) },
        attendanceRate: { value: rateNow, changePts: rateNow != null && ratePrev != null ? Math.round((rateNow - ratePrev) * 10) / 10 : null },
        openPositions: { value: open.n },
        payrollThisMonth: payroll?.latest ? { value: payroll.latest.net, changePct: payroll.changePct, period: payroll.latest.code } : null,
      },
      leaveRequests: { pending: pendingLeave.n, items: leave },
      departments, lifecycle, exceptions: { count: exceptionCount, items: exceptions }, punches, activities, payroll,
    };
  });
  res.json(out);
}));
