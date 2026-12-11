import { useState } from 'react';
import { api, fieldErrors } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Badge, Button, Card, Dialog, EmptyState, Field, StatusBadge, Tabs, useQuery, useToast } from '../components/ui.jsx';
import { date, isoToday, money, STATUS } from '../format.js';

const TYPE = { earning: 'Pendapatan', deduction: 'Potongan', employer_contribution: 'Kontribusi perusahaan', information: 'Informasi' };

function Payslip({ id, onClose }) {
  const q = useQuery(() => api(`/payroll/results/${id}`), [id]);
  return (
    <Dialog wide title="Slip gaji" onClose={onClose}>
      <Async q={q}>
        {(d) => (
          <div className="slip">
            <div className="grid-2" style={{ gap: 12 }}>
              <div><h2 style={{ fontSize: 17 }}>{d.employee_snapshot.legal_name}</h2><p className="muted">{d.employee_snapshot.employee_no} · {d.employee_snapshot.position ?? '-'} · {d.employee_snapshot.unit ?? '-'}</p></div>
              <div><strong>Periode {d.period_code}</strong><p className="muted">{date(d.start_date)} - {date(d.end_date)} · bayar {date(d.pay_date)}{d.run_type === 'off_cycle' ? ' · koreksi off-cycle' : ''}</p></div>
            </div>
            <div className="table-wrap"><table>
              <thead><tr><th>Komponen</th><th>Jenis</th><th className="r">Jumlah</th></tr></thead>
              <tbody>{d.lines.map((l) => (
                <tr key={l.component_code}>
                  <td>{l.component_name}{l.calculation_trace?.prorated && <div className="muted" style={{ fontSize: 12 }}>Dihitung proporsional {l.calculation_trace.eligible_days}/{l.calculation_trace.period_days} hari</div>}</td>
                  <td>{TYPE[l.component_type]}</td>
                  <td className="r num">{l.component_type === 'deduction' ? `- ${money(l.amount)}` : money(l.amount)}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <dl className="kv"><div><dt>Total pendapatan</dt><dd className="num">{money(d.gross)}</dd></div><div><dt>Total potongan</dt><dd className="num">{money(d.deductions)}</dd></div></dl>
            <div className="slip-total"><span>Gaji bersih</span><span className="num">{money(d.net)}</span></div>
            <p className="muted" style={{ fontSize: 12 }}>Kontribusi perusahaan dilaporkan terpisah dan tidak mengurangi gaji bersih. Pembayaran: {d.payments.length ? d.payments.map((p) => `${p.status} (${date(p.paid_at)})`).join(', ') : 'belum dibayar'}.</p>
          </div>
        )}
      </Async>
    </Dialog>
  );
}

function RunDetail({ id, onClose, onChanged }) {
  const auth = useAuth();
  const q = useQuery(() => api(`/payroll/runs/${id}`), [id]);
  const [slip, setSlip] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState(false);
  const [ref, setRef] = useState('');
  const [toast, toastNode] = useToast();
  async function act(path, msg, body) {
    setBusy(true);
    try { await api(`/payroll/runs/${id}/${path}`, { method: 'POST', body }); toast(msg); setPay(false); q.reload(); onChanged(); } catch (e) { toast(e.message, true); } finally { setBusy(false); }
  }
  const r = q.data;
  const next = r && { calculated: ['review', 'Tandai sudah ditinjau', 'payroll.run'], reviewed: ['approve', 'Setujui run', 'payroll.approve'], approved: ['lock', 'Kunci run', 'payroll.approve'] }[r.status];
  return (
    <Dialog wide title={r ? `Run #${r.run_no} periode ${r.period_code}` : 'Run payroll'} onClose={onClose} footer={r && (
      <>
        {['calculated', 'reviewed'].includes(r.status) && r.run_type === 'regular' && auth.can('payroll.run') && <Button disabled={busy} onClick={() => act('recalculate', 'Run dihitung ulang')}>Hitung ulang</Button>}
        {!['void', 'paid'].includes(r.status) && auth.can('payroll.approve') && <Button variant="danger" disabled={busy} onClick={() => act('void', 'Run dibatalkan')}>Batalkan run</Button>}
        {next && auth.can(next[2]) && <Button variant="primary" disabled={busy} onClick={() => act(next[0], 'Status run diperbarui')}>{next[1]}</Button>}
        {r.status === 'locked' && auth.can('payroll.pay') && <Button variant="primary" disabled={busy} onClick={() => setPay(true)}>Catat pembayaran</Button>}
      </>
    )}>
      <Async q={q}>
        {(d) => (
          <>
            <div className="toolbar"><StatusBadge map={STATUS.run} value={d.status} />{d.run_type === 'off_cycle' && <Badge>Off-cycle</Badge>}<span className="muted">{date(d.start_date)} - {date(d.end_date)} · bayar {date(d.pay_date)}</span></div>
            {d.input_snapshot_hash && <p className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>Snapshot input: <code>{d.input_snapshot_hash}</code>. Hasil dapat direproduksi dari snapshot dan versi komponen.</p>}
            {d.status === 'approved' && d.created_by === auth.user.id && <p role="note" className="badge warn">Pembuat run tidak dapat menyetujui run yang sama. Run ini menunggu dikunci oleh orang lain atau Anda sebagai penyetuju lain.</p>}
            <dl className="kv" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <div><dt>Karyawan</dt><dd className="num">{d.results.length}</dd></div>
              <div><dt>Total kotor</dt><dd className="num">{money(d.results.reduce((s, x) => s + Number(x.gross), 0))}</dd></div>
              <div><dt>Total potongan</dt><dd className="num">{money(d.results.reduce((s, x) => s + Number(x.deductions), 0))}</dd></div>
              <div><dt>Total bersih</dt><dd className="num">{money(d.results.reduce((s, x) => s + Number(x.net), 0))}</dd></div>
              <div><dt>Biaya kontribusi perusahaan</dt><dd className="num">{money(d.results.reduce((s, x) => s + Number(x.employer_cost), 0))}</dd></div>
            </dl>
            {d.results.length === 0 ? <EmptyState title="Run ini belum punya hasil">Tidak ada karyawan dengan hubungan kerja dan gaji yang berlaku pada periode ini.</EmptyState> : (
              <div className="table-wrap"><table>
                <caption className="sr-only">Hasil payroll per karyawan</caption>
                <thead><tr><th>Karyawan</th><th>Unit</th><th className="r">Kotor</th><th className="r">Potongan</th><th className="r">Bersih</th><th>Bayar</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                <tbody>{d.results.map((x) => (
                  <tr key={x.id}>
                    <td><strong>{x.employee_snapshot.legal_name}</strong><div className="muted" style={{ fontSize: 12 }}>{x.employee_snapshot.employee_no}</div></td>
                    <td>{x.employee_snapshot.unit ?? '-'}</td>
                    <td className="r num">{money(x.gross)}</td><td className="r num">{money(x.deductions)}</td><td className="r num"><strong>{money(x.net)}</strong></td>
                    <td>{x.payment_status ? <Badge tone="ok">Dibayar</Badge> : <Badge tone="mute">Belum</Badge>}</td>
                    <td><Button size="sm" onClick={() => setSlip(x.id)}>Slip</Button></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </>
        )}
      </Async>
      {pay && (
        <Dialog title="Catat pembayaran" onClose={() => setPay(false)} footer={<><Button onClick={() => setPay(false)}>Batal</Button><Button variant="primary" disabled={busy || !ref.trim()} onClick={() => act('pay', 'Pembayaran dicatat', { payment_reference: ref.trim() })}>Catat sebagai dibayar</Button></>}>
          <Field label="Referensi batch pembayaran" hint="Contoh: nomor batch transfer bank. Pembayaran dicatat terpisah dari hasil perhitungan.">{(p) => <input {...p} className="input" value={ref} onChange={(e) => setRef(e.target.value)} />}</Field>
        </Dialog>
      )}
      {slip && <Payslip id={slip} onClose={() => setSlip(null)} />}
      {toastNode}
    </Dialog>
  );
}

function PeriodForm({ onClose, onDone }) {
  const t = new Date();
  const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const [f, setF] = useState({ code: first.slice(0, 7), start_date: first, end_date: last, pay_date: last });
  const [err, setErr] = useState(null);
  const fe = fieldErrors(err);
  async function save() { try { await api('/payroll/periods', { method: 'POST', body: f }); onDone('Periode dibuat'); } catch (e) { setErr(e); } }
  return (
    <Dialog title="Buat periode payroll" onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" onClick={save}>Simpan periode</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        <div className="wide"><Field label="Kode periode" error={fe.code}>{(p) => <input {...p} className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field></div>
        <Field label="Mulai">{(p) => <input {...p} className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />}</Field>
        <Field label="Selesai">{(p) => <input {...p} className="input" type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />}</Field>
        <Field label="Tanggal bayar" hint="Tidak boleh sebelum periode berakhir">{(p) => <input {...p} className="input" type="date" value={f.pay_date} onChange={(e) => setF({ ...f, pay_date: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}

function ComponentForm({ comp, onClose, onDone }) {
  const cur = comp?.versions?.[0]?.formula;
  const [f, setF] = useState({ code: comp?.code ?? '', name: comp?.name ?? '', component_type: comp?.component_type ?? 'earning', tax_treatment: comp?.tax_treatment ?? 'taxable', ftype: cur?.type ?? 'fixed_amount', amount: cur?.amount ?? '', rate: cur?.rate ?? '', max_base: cur?.max_base ?? '', valid_from: isoToday() });
  const [err, setErr] = useState(null);
  const fe = fieldErrors(err);
  async function save() {
    const formula = f.ftype === 'fixed_amount' ? { type: 'fixed_amount', amount: String(f.amount) } : { type: 'percent_of_base', rate: String(f.rate), ...(f.max_base ? { max_base: String(f.max_base) } : {}) };
    try {
      if (comp) await api(`/payroll/components/${comp.id}/versions`, { method: 'POST', body: { formula, valid_from: f.valid_from } });
      else await api('/payroll/components', { method: 'POST', body: { code: f.code, name: f.name, component_type: f.component_type, tax_treatment: f.tax_treatment, formula, valid_from: f.valid_from } });
      onDone(comp ? 'Versi baru diterbitkan' : 'Komponen dibuat');
    } catch (e) { setErr(e); }
  }
  return (
    <Dialog title={comp ? `Versi baru ${comp.code}` : 'Tambah komponen payroll'} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" onClick={save}>{comp ? 'Terbitkan versi' : 'Simpan komponen'}</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      {comp && <p className="muted">Versi yang sudah terbit tidak diubah. Perubahan formula menjadi versi baru dan tidak memengaruhi run yang sudah dihitung.</p>}
      <div className="form-grid">
        {!comp && <>
          <Field label="Kode" error={fe.code}>{(p) => <input {...p} className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
          <Field label="Nama">{(p) => <input {...p} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Jenis">{(p) => <select {...p} className="input" value={f.component_type} onChange={(e) => setF({ ...f, component_type: e.target.value })}>{Object.entries(TYPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
          <Field label="Perlakuan pajak">{(p) => <select {...p} className="input" value={f.tax_treatment} onChange={(e) => setF({ ...f, tax_treatment: e.target.value })}><option value="taxable">Kena pajak</option><option value="non_taxable">Tidak kena pajak</option><option value="not_applicable">Tidak berlaku</option></select>}</Field>
        </>}
        <Field label="Metode hitung">{(p) => <select {...p} className="input" value={f.ftype} onChange={(e) => setF({ ...f, ftype: e.target.value })}><option value="fixed_amount">Jumlah tetap</option><option value="percent_of_base">Persen dari gaji pokok</option></select>}</Field>
        <Field label="Berlaku mulai">{(p) => <input {...p} className="input" type="date" value={f.valid_from} onChange={(e) => setF({ ...f, valid_from: e.target.value })} />}</Field>
        {f.ftype === 'fixed_amount'
          ? <div className="wide"><Field label="Jumlah (IDR)">{(p) => <input {...p} className="input" inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d]/g, '') })} />}</Field></div>
          : <>
              <Field label="Tarif (desimal)" hint="0.01 berarti 1%">{(p) => <input {...p} className="input" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}</Field>
              <Field label="Batas dasar perhitungan (opsional)" hint="Dasar hitung dibatasi sampai nilai ini">{(p) => <input {...p} className="input" inputMode="numeric" value={f.max_base} onChange={(e) => setF({ ...f, max_base: e.target.value.replace(/[^\d]/g, '') })} />}</Field>
            </>}
      </div>
      <p className="muted" style={{ fontSize: 12 }}>Tarif dan batas diisi sendiri oleh tenant. Aturan pajak dan BPJS Indonesia harus divalidasi sebagai rule pack berversi sebelum go-live.</p>
    </Dialog>
  );
}

function Formula({ f }) {
  return f.type === 'fixed_amount' ? <>{money(f.amount)} tetap</> : <>{Number(f.rate) * 100}% dari gaji pokok{f.max_base ? `, dasar maks ${money(f.max_base)}` : ''}</>;
}

export default function Payroll() {
  const auth = useAuth();
  const staff = auth.canAny('payroll.read', 'payroll.run');
  const [tab, setTab] = useState(staff ? 'runs' : 'mine');
  const [openRun, setOpenRun] = useState(null);
  const [slip, setSlip] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [toast, toastNode] = useToast();
  const runs = useQuery(() => (staff ? api('/payroll/runs') : Promise.resolve([])), [staff]);
  const periods = useQuery(() => (staff ? api('/payroll/periods') : Promise.resolve([])), [staff]);
  const comps = useQuery(() => (staff ? api('/payroll/components') : Promise.resolve([])), [staff]);
  const mine = useQuery(() => (auth.can('payslip.self') ? api('/payroll/my-payslips') : Promise.resolve([])), []);
  const refresh = () => { runs.reload(); periods.reload(); comps.reload(); };

  async function createRun(period) {
    try { const r = await api('/payroll/runs', { method: 'POST', body: { period_id: period.id } }); toast(`Run dibuat dan dihitung untuk ${r.employees} karyawan`); refresh(); setTab('runs'); setOpenRun(r.id); } catch (e) { toast(e.message, true); }
  }
  const tabs = [...(staff ? [['runs', 'Run payroll'], ['periods', 'Periode'], ['components', 'Komponen']] : []), ...(auth.can('payslip.self') ? [['mine', 'Slip gaji saya']] : [])];

  return (
    <>
      <div className="page-head">
        <div><h1>Payroll</h1><p>Hasil dihitung dari snapshot data. Run yang dikunci tidak dapat diubah, koreksi dibuat lewat run off-cycle.</p></div>
        {staff && auth.can('payroll.run') && tab === 'periods' && <Button variant="primary" icon="plus" onClick={() => setDlg({ kind: 'period' })}>Buat periode</Button>}
        {staff && auth.can('payroll.run') && tab === 'components' && <Button variant="primary" icon="plus" onClick={() => setDlg({ kind: 'comp' })}>Tambah komponen</Button>}
      </div>
      <Card>
        <Tabs label="Bagian payroll" value={tab} onChange={setTab} tabs={tabs} />
        <div style={{ marginTop: 14 }}>
          {tab === 'runs' && (
            <Async q={runs} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada run payroll">Buat periode, lalu hitung run pertamanya dari tab Periode.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Run payroll</caption>
                  <thead><tr><th>Periode</th><th>Run</th><th>Status</th><th className="r">Karyawan</th><th className="r">Kotor</th><th className="r">Bersih</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.period_code}</strong><div className="muted num" style={{ fontSize: 12 }}>bayar {date(r.pay_date)}</div></td>
                      <td>#{r.run_no}{r.run_type === 'off_cycle' ? ' off-cycle' : ''}</td><td><StatusBadge map={STATUS.run} value={r.status} /></td>
                      <td className="r num">{r.employee_count}</td><td className="r num">{money(r.gross)}</td><td className="r num"><strong>{money(r.net)}</strong></td>
                      <td>{auth.can('payroll.read') && <Button size="sm" onClick={() => setOpenRun(r.id)}>Buka</Button>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
          {tab === 'periods' && (
            <Async q={periods} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada periode payroll">Periode tidak boleh tumpang tindih dalam kalender payroll yang sama.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Periode payroll</caption>
                  <thead><tr><th>Kode</th><th>Rentang</th><th>Tanggal bayar</th><th className="r">Run</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                  <tbody>{rows.map((p) => (
                    <tr key={p.id}><td><strong>{p.code}</strong></td><td className="num">{date(p.start_date)} - {date(p.end_date)}</td><td className="num">{date(p.pay_date)}</td><td className="r num">{p.run_count}</td>
                      <td>{auth.can('payroll.run') && p.run_count === 0 && <Button size="sm" variant="primary" onClick={() => createRun(p)}>Hitung payroll</Button>}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
          {tab === 'components' && (
            <Async q={comps} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada komponen">Tanpa komponen, payroll hanya menghitung gaji pokok.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Komponen payroll</caption>
                  <thead><tr><th>Kode</th><th>Nama</th><th>Jenis</th><th>Formula berlaku</th><th>Versi</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                  <tbody>{rows.map((c) => (
                    <tr key={c.id}>
                      <td className="num">{c.code}</td><td><strong>{c.name}</strong></td><td>{TYPE[c.component_type]}</td>
                      <td>{c.versions[0] ? <Formula f={c.versions[0].formula} /> : '-'}</td><td className="num">v{c.versions[0]?.version_no ?? 0}</td>
                      <td>{auth.can('payroll.run') && <Button size="sm" onClick={() => setDlg({ kind: 'comp', row: c })}>Versi baru</Button>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
          {tab === 'mine' && (
            <Async q={mine} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada slip gaji">Slip muncul setelah run payroll periode Anda disetujui.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Slip gaji saya</caption>
                  <thead><tr><th>Periode</th><th className="r">Pendapatan</th><th className="r">Potongan</th><th className="r">Gaji bersih</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                  <tbody>{rows.map((r) => <tr key={r.id}><td><strong>{r.period_code}</strong>{r.run_type === 'off_cycle' ? ' (koreksi)' : ''}</td><td className="r num">{money(r.gross)}</td><td className="r num">{money(r.deductions)}</td><td className="r num"><strong>{money(r.net)}</strong></td><td><Button size="sm" onClick={() => setSlip(r.id)}>Lihat slip</Button></td></tr>)}</tbody>
                </table></div>
              )}
            </Async>
          )}
        </div>
      </Card>
      {openRun && <RunDetail id={openRun} onClose={() => setOpenRun(null)} onChanged={refresh} />}
      {slip && <Payslip id={slip} onClose={() => setSlip(null)} />}
      {dlg?.kind === 'period' && <PeriodForm onClose={() => setDlg(null)} onDone={(m) => { setDlg(null); toast(m); refresh(); }} />}
      {dlg?.kind === 'comp' && <ComponentForm comp={dlg.row} onClose={() => setDlg(null)} onDone={(m) => { setDlg(null); toast(m); refresh(); }} />}
      {toastNode}
    </>
  );
}
