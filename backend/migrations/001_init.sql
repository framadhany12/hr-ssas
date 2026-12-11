-- HR SaaS Platform: fondasi multi-tenant (PostgreSQL)
-- Mengikuti template.md bagian 4, 5, 6 dan 12.
-- Catatan: user_account.tenant_id TIDAK dibuat UNIQUE (template.md baris 297 membuatnya UNIQUE,
-- yang membatasi tenant hanya punya satu akun). Aturan "satu akun satu tenant" ditegakkan oleh
-- UNIQUE(lower(email)) dan FK tenant_id.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------- platform
CREATE TABLE plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  entitlements jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE tenant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL,
  display_name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Jakarta',
  currency_code char(3) NOT NULL DEFAULT 'IDR',
  locale text NOT NULL DEFAULT 'id-ID',
  retention_days integer NOT NULL DEFAULT 1825 CHECK (retention_days > 0),
  status text NOT NULL CHECK (status IN ('trial','active','grace','suspended','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_subscription (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  plan_id uuid NOT NULL REFERENCES plan(id) ON DELETE RESTRICT,
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly','annual','perpetual')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  trial_ends_at timestamptz,
  status text NOT NULL CHECK (status IN ('trial','active','grace','suspended','cancelled')),
  licensed_version text,
  UNIQUE (tenant_id, id),
  CHECK (ends_at IS NULL OR ends_at >= starts_at),
  CHECK (billing_cycle <> 'perpetual' OR licensed_version IS NOT NULL)
);

-- ---------------------------------------------------------------- iam
CREATE TABLE user_account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  email text NOT NULL,
  full_name text NOT NULL,
  password_hash text,
  status text NOT NULL CHECK (status IN ('invited','active','locked','disabled')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX uq_user_email_lower ON user_account (lower(email));

CREATE TABLE role (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE permission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  description text NOT NULL
);

CREATE TABLE role_permission (
  tenant_id uuid NOT NULL,
  role_id uuid NOT NULL,
  permission_id uuid NOT NULL REFERENCES permission(id) ON DELETE RESTRICT,
  PRIMARY KEY (tenant_id, role_id, permission_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES role(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE user_role (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  scope_type text NOT NULL DEFAULT 'tenant' CHECK (scope_type IN ('tenant','org_unit','work_location')),
  scope_id uuid,
  CHECK ((scope_type = 'tenant') = (scope_id IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES user_account(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, role_id) REFERENCES role(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_user_role ON user_role (tenant_id, user_id, role_id, scope_type, COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------- org
CREATE TABLE org_unit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  parent_id uuid,
  code text NOT NULL,
  name text NOT NULL,
  unit_type text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  is_active boolean NOT NULL DEFAULT true,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CHECK (parent_id IS NULL OR parent_id <> id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES org_unit(tenant_id, id) ON DELETE RESTRICT
);
-- BR-ORG-004: kode unik dalam tenant untuk unit yang masih aktif
CREATE UNIQUE INDEX uq_org_unit_code_active ON org_unit (tenant_id, code) WHERE is_active;

CREATE TABLE work_location (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  address jsonb,
  latitude numeric(9,6),
  longitude numeric(9,6),
  radius_m integer,
  is_active boolean NOT NULL DEFAULT true,
  CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  CHECK (radius_m IS NULL OR radius_m > 0),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE position (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  title text NOT NULL,
  grade text,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

-- ---------------------------------------------------------------- people
CREATE TABLE employee (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  employee_no text NOT NULL,
  user_id uuid,
  legal_name text NOT NULL,
  preferred_name text,
  email text,
  phone text,
  status text NOT NULL CHECK (status IN ('pre_hire','active','on_leave','suspended','terminated')),
  hired_at date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_no),
  FOREIGN KEY (tenant_id, user_id) REFERENCES user_account(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_employee_user ON employee (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX ix_employee_status ON employee (tenant_id, status);

CREATE TABLE employment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  employment_type text NOT NULL CHECK (employment_type IN ('permanent','contract','probation','intern','part_time')),
  start_date date NOT NULL,
  end_date date,
  status text NOT NULL CHECK (status IN ('active','ended')),
  end_reason text,
  CHECK (end_date IS NULL OR end_date >= start_date),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
);

CREATE TABLE employee_assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  org_unit_id uuid,
  position_id uuid,
  manager_employee_id uuid,
  work_location_id uuid,
  is_primary boolean NOT NULL DEFAULT true,
  valid_from date NOT NULL,
  valid_to date,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CHECK (manager_employee_id IS NULL OR manager_employee_id <> employee_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_unit(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, position_id) REFERENCES position(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, manager_employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, work_location_id) REFERENCES work_location(tenant_id, id) ON DELETE RESTRICT,
  -- BR-EMP-004 / catatan 13: satu primary assignment pada satu waktu
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&) WHERE (is_primary)
);
CREATE INDEX ix_assignment_emp ON employee_assignment (tenant_id, employee_id, valid_from);
CREATE INDEX ix_assignment_unit ON employee_assignment (tenant_id, org_unit_id) WHERE valid_to IS NULL;

CREATE TABLE compensation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  base_salary numeric(19,4) NOT NULL CHECK (base_salary >= 0),
  currency_code char(3) NOT NULL,
  pay_frequency text NOT NULL DEFAULT 'monthly' CHECK (pay_frequency IN ('monthly','biweekly','weekly')),
  valid_from date NOT NULL,
  valid_to date,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&)
);
CREATE INDEX ix_compensation_emp ON compensation (tenant_id, employee_id, valid_from);

-- ---------------------------------------------------------------- files, audit
CREATE TABLE file_object (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  storage_key text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  checksum text NOT NULL,
  purpose text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE audit_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  actor_user_id uuid,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  summary text,
  before_json jsonb,
  after_json jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  request_id text,
  UNIQUE (tenant_id, id)
);
CREATE INDEX ix_audit_time ON audit_event (tenant_id, occurred_at DESC);

-- ---------------------------------------------------------------- time & attendance
CREATE TABLE attendance_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('check_in','check_out')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  device_time timestamptz,
  tenant_timezone text NOT NULL,
  work_date date NOT NULL,
  lat numeric(9,6),
  lon numeric(9,6),
  accuracy_m numeric(8,2),
  selfie_file_id uuid,
  source text NOT NULL DEFAULT 'web' CHECK (source IN ('web','mobile','admin')),
  verification_status text NOT NULL CHECK (verification_status IN ('verified','exception','not_required')),
  exception_reason text,
  review_status text NOT NULL DEFAULT 'none' CHECK (review_status IN ('none','pending','accepted','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  CHECK (lon IS NULL OR lon BETWEEN -180 AND 180),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, selfie_file_id) REFERENCES file_object(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_att_event_time ON attendance_event (tenant_id, occurred_at);
CREATE INDEX ix_att_event_emp ON attendance_event (tenant_id, employee_id, work_date);

CREATE TABLE attendance_day (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  first_in timestamptz,
  last_out timestamptz,
  worked_minutes integer NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  status text NOT NULL CHECK (status IN ('present','late','incomplete','absent','leave','exception')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_id, work_date),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_att_day_date ON attendance_day (tenant_id, work_date);

-- ---------------------------------------------------------------- workflow
CREATE TABLE workflow_definition (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  active_version_id uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE workflow_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no > 0),
  definition_json jsonb NOT NULL,
  published_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, definition_id, version_no),
  FOREIGN KEY (tenant_id, definition_id) REFERENCES workflow_definition(tenant_id, id) ON DELETE RESTRICT
);
ALTER TABLE workflow_definition
  ADD CONSTRAINT fk_active_workflow_version
  FOREIGN KEY (tenant_id, active_version_id) REFERENCES workflow_version(tenant_id, id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE workflow_instance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  version_id uuid NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('running','approved','rejected','cancelled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES workflow_version(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_wf_instance_subject ON workflow_instance (tenant_id, subject_type, subject_id);

CREATE TABLE workflow_task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  step_key text NOT NULL,
  assignee_type text NOT NULL CHECK (assignee_type IN ('user','role')),
  assignee_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('open','approved','rejected','cancelled')),
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, instance_id) REFERENCES workflow_instance(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_wf_task_open ON workflow_task (tenant_id, status, assignee_id);

CREATE TABLE workflow_decision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  task_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve','reject')),
  comment text,
  idempotency_key text,
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES workflow_task(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, actor_user_id) REFERENCES user_account(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_wf_decision_idem ON workflow_decision (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------- leave
CREATE TABLE leave_type (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  unit text NOT NULL DEFAULT 'day' CHECK (unit IN ('day','hour')),
  paid_flag boolean NOT NULL DEFAULT true,
  allow_overlap boolean NOT NULL DEFAULT false,
  accrual_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE leave_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  quantity numeric(8,2) NOT NULL CHECK (quantity > 0),
  reason text,
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled')),
  workflow_instance_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES leave_type(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, workflow_instance_id) REFERENCES workflow_instance(tenant_id, id) ON DELETE RESTRICT,
  -- BR-LEV-003: cuti approved tidak overlap untuk karyawan yang sama
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(start_date, end_date, '[]') WITH &&) WHERE (status = 'approved')
);
CREATE INDEX ix_leave_req_status ON leave_request (tenant_id, status);
CREATE INDEX ix_leave_req_emp ON leave_request (tenant_id, employee_id, start_date);

CREATE TABLE leave_balance_txn (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  effective_date date NOT NULL,
  amount numeric(8,2) NOT NULL,
  txn_type text NOT NULL CHECK (txn_type IN ('opening','accrual','adjustment','usage','expiry','reversal')),
  source_type text NOT NULL,
  source_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (txn_type NOT IN ('usage','expiry') OR amount < 0),
  CHECK (txn_type NOT IN ('opening','accrual') OR amount > 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, leave_type_id) REFERENCES leave_type(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_leave_txn ON leave_balance_txn (tenant_id, employee_id, leave_type_id);

-- ---------------------------------------------------------------- payroll
CREATE TABLE payroll_period (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  calendar_code text NOT NULL DEFAULT 'monthly',
  code text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  pay_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  CHECK (end_date >= start_date),
  CHECK (pay_date >= end_date),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, calendar_code, code),
  -- BR-PAY-007: periode tidak overlap dalam kalender payroll yang sama
  EXCLUDE USING gist (tenant_id WITH =, calendar_code WITH =, daterange(start_date, end_date, '[]') WITH &&)
);
CREATE INDEX ix_payroll_period ON payroll_period (tenant_id, start_date);

CREATE TABLE pay_component (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  component_type text NOT NULL CHECK (component_type IN ('earning','deduction','employer_contribution','information')),
  tax_treatment text NOT NULL DEFAULT 'taxable' CHECK (tax_treatment IN ('taxable','non_taxable','not_applicable')),
  calculation_method text NOT NULL CHECK (calculation_method IN ('fixed_amount','percent_of_base')),
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE pay_component_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  component_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no > 0),
  formula_json jsonb NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  published_at timestamptz,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, component_id, version_no),
  FOREIGN KEY (tenant_id, component_id) REFERENCES pay_component(tenant_id, id) ON DELETE RESTRICT,
  EXCLUDE USING gist (tenant_id WITH =, component_id WITH =, daterange(valid_from, valid_to, '[]') WITH &&)
);

CREATE TABLE payroll_run (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  period_id uuid NOT NULL,
  run_no integer NOT NULL CHECK (run_no > 0),
  run_type text NOT NULL DEFAULT 'regular' CHECK (run_type IN ('regular','off_cycle')),
  origin_run_id uuid,
  currency_code char(3) NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','calculated','reviewed','approved','locked','paid','void')),
  input_snapshot_hash text,
  calculated_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  locked_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (run_type = 'regular' OR origin_run_id IS NOT NULL),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, period_id, run_no),
  FOREIGN KEY (tenant_id, period_id) REFERENCES payroll_period(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, origin_run_id) REFERENCES payroll_run(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_payroll_run ON payroll_run (tenant_id, period_id);

CREATE TABLE payroll_result (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  gross numeric(19,4) NOT NULL,
  deductions numeric(19,4) NOT NULL,
  employer_cost numeric(19,4) NOT NULL DEFAULT 0,
  net numeric(19,4) NOT NULL,
  currency_code char(3) NOT NULL,
  employee_snapshot jsonb NOT NULL,
  CHECK (net = gross - deductions),
  UNIQUE (tenant_id, id),
  UNIQUE (run_id, employee_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES payroll_run(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employee(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_payroll_result_run ON payroll_result (tenant_id, run_id);

CREATE TABLE payroll_result_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  payroll_result_id uuid NOT NULL,
  component_code text NOT NULL,
  component_name text NOT NULL,
  component_type text NOT NULL CHECK (component_type IN ('earning','deduction','employer_contribution','information')),
  component_version_id uuid,
  quantity numeric(12,4) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  rate numeric(19,6) NOT NULL DEFAULT 0,
  amount numeric(19,4) NOT NULL CHECK (amount >= 0),
  source_ref text,
  calculation_trace jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, payroll_result_id) REFERENCES payroll_result(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, component_version_id) REFERENCES pay_component_version(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_payroll_line ON payroll_result_line (tenant_id, payroll_result_id);

CREATE TABLE payroll_payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  payroll_result_id uuid NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(),
  amount numeric(19,4) NOT NULL,
  payment_reference text,
  status text NOT NULL CHECK (status IN ('paid','partial','failed','reversed')),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, payroll_result_id) REFERENCES payroll_result(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX ix_payroll_payment ON payroll_payment (tenant_id, payroll_result_id);

-- ---------------------------------------------------------------- append-only & immutability
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% pada % tidak diizinkan: tabel append-only', TG_OP, TG_TABLE_NAME USING ERRCODE = '55000';
END $$;

-- attendance_event hanya boleh diubah kolom review (accept/reject exception); sisanya immutable
CREATE FUNCTION attendance_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE pada attendance_event tidak diizinkan' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - 'review_status' - 'reviewed_by' - 'reviewed_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'review_status' - 'reviewed_by' - 'reviewed_at') THEN
    RAISE EXCEPTION 'attendance_event append-only: hanya kolom review yang boleh berubah' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_attendance_event_guard BEFORE UPDATE OR DELETE ON attendance_event
  FOR EACH ROW EXECUTE FUNCTION attendance_event_guard();

CREATE TRIGGER trg_leave_txn_append_only BEFORE UPDATE OR DELETE ON leave_balance_txn
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_wf_decision_append_only BEFORE UPDATE OR DELETE ON workflow_decision
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_event
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_payroll_payment_append_only BEFORE UPDATE OR DELETE ON payroll_payment
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- versi published immutable (BR-WF-001, BR-PAY-002)
CREATE FUNCTION published_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'versi published tidak dapat dihapus' USING ERRCODE = '55000';
    END IF;
    -- pay_component_version boleh menutup valid_to saat versi baru terbit
    IF TG_TABLE_NAME = 'pay_component_version' THEN
      IF (to_jsonb(NEW) - 'valid_to') IS DISTINCT FROM (to_jsonb(OLD) - 'valid_to') THEN
        RAISE EXCEPTION 'versi published immutable' USING ERRCODE = '55000';
      END IF;
    ELSE
      RAISE EXCEPTION 'versi published immutable' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_wf_version_immutable BEFORE UPDATE OR DELETE ON workflow_version
  FOR EACH ROW EXECUTE FUNCTION published_version_guard();
CREATE TRIGGER trg_pay_version_immutable BEFORE UPDATE OR DELETE ON pay_component_version
  FOR EACH ROW EXECUTE FUNCTION published_version_guard();

-- BR-PAY-004: run locked/paid tidak dapat diubah; hasil & line ikut terkunci
CREATE FUNCTION payroll_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_run uuid; v_status text; v_tenant uuid;
BEGIN
  IF TG_TABLE_NAME = 'payroll_run' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'payroll_run tidak dapat dihapus' USING ERRCODE = '55000';
    END IF;
    IF OLD.status IN ('locked','paid','void') AND NOT (
         (OLD.status = 'locked' AND NEW.status IN ('paid','void') AND NEW.input_snapshot_hash IS NOT DISTINCT FROM OLD.input_snapshot_hash)
      OR (OLD.status = 'paid' AND NEW.status = 'paid')
    ) THEN
      RAISE EXCEPTION 'payroll_run % sudah % dan tidak dapat diubah', OLD.id, OLD.status USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'payroll_result' THEN
    v_run := COALESCE(NEW.run_id, OLD.run_id); v_tenant := COALESCE(NEW.tenant_id, OLD.tenant_id);
  ELSE
    SELECT run_id, tenant_id INTO v_run, v_tenant FROM payroll_result
      WHERE id = COALESCE(NEW.payroll_result_id, OLD.payroll_result_id);
  END IF;
  SELECT status INTO v_status FROM payroll_run WHERE id = v_run AND tenant_id = v_tenant;
  IF v_status IN ('locked','paid','void','approved') THEN
    RAISE EXCEPTION 'hasil payroll tidak dapat diubah, run berstatus %', v_status USING ERRCODE = '55000';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_payroll_run_lock BEFORE UPDATE OR DELETE ON payroll_run
  FOR EACH ROW EXECUTE FUNCTION payroll_lock_guard();
CREATE TRIGGER trg_payroll_result_lock BEFORE INSERT OR UPDATE OR DELETE ON payroll_result
  FOR EACH ROW EXECUTE FUNCTION payroll_lock_guard();
CREATE TRIGGER trg_payroll_line_lock BEFORE INSERT OR UPDATE OR DELETE ON payroll_result_line
  FOR EACH ROW EXECUTE FUNCTION payroll_lock_guard();

-- ---------------------------------------------------------------- login lookup
-- Login terjadi sebelum tenant diketahui. Fungsi SECURITY DEFINER ini satu-satunya jalan baca
-- user_account lintas tenant, hanya mengembalikan satu baris untuk satu email.
CREATE FUNCTION auth_lookup(p_email text)
RETURNS TABLE (id uuid, tenant_id uuid, full_name text, email text, password_hash text, status text, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, u.full_name, u.email, u.password_hash, u.status, t.status
  FROM user_account u JOIN tenant t ON t.id = u.tenant_id
  WHERE lower(u.email) = lower(p_email)
$$;
REVOKE ALL ON FUNCTION auth_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_lookup(text) TO hr_app;

-- ---------------------------------------------------------------- RLS (template.md bagian 6)
-- Policy di setiap tabel ber-tenant_id. current_setting kosong => NULL => tidak ada baris.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    -- user_account dibaca lewat auth_lookup (definer); tabel lain di-FORCE
    IF r.table_name <> 'user_account' THEN
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', r.table_name);
    END IF;
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      r.table_name);
  END LOOP;
END $$;

ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants untuk role aplikasi
GRANT USAGE ON SCHEMA public TO hr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hr_app;
-- katalog global: baca saja
REVOKE INSERT, UPDATE, DELETE ON plan, permission FROM hr_app;
-- tabel append-only / tidak boleh hard delete dari aplikasi
REVOKE UPDATE, DELETE ON audit_event, leave_balance_txn, workflow_decision, payroll_payment FROM hr_app;
REVOKE DELETE ON attendance_event, attendance_day, employee, employment, employee_assignment, compensation,
  payroll_run, payroll_period, leave_request, org_unit, position, work_location,
  tenant, tenant_subscription FROM hr_app;
REVOKE INSERT, UPDATE, DELETE ON tenant, tenant_subscription FROM hr_app;
GRANT UPDATE (timezone, locale, display_name, retention_days) ON tenant TO hr_app;
GRANT EXECUTE ON FUNCTION auth_lookup(text) TO hr_app;
