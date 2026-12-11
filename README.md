# HR SaaS Platform

Website HR dan payroll multi-tenant. Backend Node.js (Express), tampilan React (Vite), database PostgreSQL.
Dasar desain: `../template.md` (data design dan business rules). Tampilan mengikuti gambar template di folder induk.

## Menjalankan (satu perintah)

```bash
npm start
```

Perintah ini memasang dependensi, membuat rahasia di `backend/.env`, meminta password PostgreSQL sekali (disimpan hanya di `.env`),
membuat database `hrsaas` dan role `hr_app`, migrasi, seed, build tampilan, lalu menjalankan semuanya di http://localhost:4000.
Password juga bisa diisi manual di `DB_ADMIN_PASSWORD` pada `backend/.env`.

## Menjalankan manual (pengembangan)

Prasyarat: Node.js 20+, PostgreSQL yang sedang berjalan, dan akun PostgreSQL yang boleh membuat database dan role.

```bash
cd backend
cp .env.example .env        # isi DB_ADMIN_PASSWORD, DB_APP_PASSWORD, JWT_SECRET
npm install
npm run setup               # membuat database hrsaas + role hr_app, migrasi, lalu seed data contoh
npm run dev                 # API di http://localhost:4000

cd ../frontend
npm install
npm run dev                 # http://localhost:5173 (proxy /api ke :4000)
```

Akun demo (password `Demo12345!`): `admin@contoh.co.id` (HR Admin), `manager@contoh.co.id`, `karyawan@contoh.co.id`.
`admin@tetangga.id` milik tenant kedua, dipakai untuk menguji isolasi.

Tes isolasi tenant dan aturan data: `cd backend && npm test`.

## Keputusan desain

- **Isolasi tenant berlapis:** kolom `tenant_id` di semua tabel bisnis, composite FK `(tenant_id, id)`, dan RLS (`FORCE`) dengan
  `app.tenant_id` yang di-set `SET LOCAL` per transaksi dari token yang diverifikasi server. Aplikasi memakai role `hr_app`
  (bukan owner, tanpa BYPASSRLS). Login memakai fungsi `auth_lookup` (SECURITY DEFINER) karena tenant belum diketahui.
- **Perbedaan dari `template.md`:** `user_account.tenant_id` tidak dibuat `UNIQUE` (DDL di dokumen membuat satu tenant hanya bisa punya satu akun).
  "Satu akun satu tenant" ditegakkan oleh `UNIQUE (lower(email))` dan FK `tenant_id`.
- **Append-only:** `attendance_event` (kecuali kolom review), `leave_balance_txn`, `workflow_decision`, `payroll_payment`, `audit_event`.
  Versi workflow dan komponen payroll yang sudah terbit tidak dapat diubah. Run payroll yang `locked` beserta hasilnya terkunci oleh trigger.
- **Payroll:** formula komponen berversi di `pay_component_version.formula_json` (jumlah tetap atau persen dari gaji pokok, dengan batas dasar opsional).
  Tidak ada tarif pajak/BPJS di kode. Komponen contoh di seed hanyalah angka demo, bukan aturan regulasi (BR-PAY-010).
  Perhitungan uang memakai BigInt berskala tetap, tanpa floating point. Pembuat run tidak boleh menyetujui run yang sama.
- **Di luar cakupan versi ini:** upload selfie, designer workflow, rule pack pajak Indonesia, aplikasi mobile ESS/MSS,
  shift dan jadwal (jam kerja memakai kebijakan default 09:00 + toleransi 15 menit di `backend/src/lib/attendance.js`),
  scope akses role per unit/lokasi (kolom ada di skema, penegakannya baru tingkat tenant).
