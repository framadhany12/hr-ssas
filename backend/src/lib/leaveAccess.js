// Apakah pengguna boleh memutuskan pengajuan cuti: task terbuka ditugaskan ke dia (atau role-nya),
// HR Admin boleh memutuskan task manager, dan tidak pernah untuk pengajuannya sendiri (BR-WF-005, BR-WF-007).
// $u = user id, $e = employee id pengguna (boleh null), $h = apakah pengguna hr_admin.
export const canDecideSql = (u, e, h) => `(
  lr.employee_id IS DISTINCT FROM ${e}::uuid AND EXISTS (
    SELECT 1 FROM workflow_task t WHERE t.instance_id = lr.workflow_instance_id AND t.status = 'open' AND (
      (t.assignee_type = 'user' AND (t.assignee_id = ${u}::uuid OR ${h}::boolean))
      OR (t.assignee_type = 'role' AND EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = ${u}::uuid AND ur.role_id = t.assignee_id))
    )))`;
