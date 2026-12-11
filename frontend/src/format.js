const idr = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('id-ID');
export const money = (v) => (v == null || v === '' ? '-' : idr.format(Number(v)));
export const compactMoney = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1e9) return `Rp${(n / 1e9).toFixed(1).replace('.', ',')} M`;
  if (Math.abs(n) >= 1e6) return `Rp${(n / 1e6).toFixed(1).replace('.', ',')} jt`;
  return idr.format(n);
};
export const number = (v) => (v == null ? '-' : num.format(Number(v)));

const dateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
export const date = (v) => (v ? dateFmt.format(new Date(String(v).length === 10 ? `${v}T00:00:00` : v)) : '-');
export const time = (v) => (v ? timeFmt.format(new Date(v)).replace('.', ':') : '-');
export const dateTime = (v) => (v ? `${date(v)}, ${time(v)}` : '-');
export const isoToday = () => new Date().toISOString().slice(0, 10);

export function relative(v) {
  const diff = (Date.now() - new Date(v).getTime()) / 1000;
  if (diff < 60) return 'baru saja';
  if (diff < 3600) return `${Math.floor(diff / 60)} menit lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} jam lalu`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} hari lalu`;
  return date(v);
}

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');

// pasangan latar/teks avatar, semuanya lulus 4.5:1
const AV = [['#dbe7ff', '#1e40af'], ['#ffe6da', '#9a3412'], ['#dcf4e4', '#166534'], ['#efe3ff', '#6b21a8'], ['#fdeaea', '#991b1b'], ['#e0f2fe', '#075985']];
export const avatarColors = (name = '') => AV[[...name].reduce((s, ch) => s + ch.charCodeAt(0), 0) % AV.length];

export const STATUS = {
  employee: { active: ['Aktif', 'ok'], on_leave: ['Cuti', 'warn'], suspended: ['Ditangguhkan', 'bad'], terminated: ['Berhenti', 'mute'], pre_hire: ['Belum mulai', ''] },
  leave: { pending: ['Menunggu', 'warn'], approved: ['Disetujui', 'ok'], rejected: ['Ditolak', 'bad'], cancelled: ['Dibatalkan', 'mute'] },
  attendance: { present: ['Hadir', 'ok'], late: ['Terlambat', 'warn'], incomplete: ['Belum pulang', 'warn'], absent: ['Tidak hadir', 'bad'], leave: ['Cuti', ''], exception: ['Perlu ditinjau', 'bad'] },
  run: { draft: ['Draf', 'mute'], calculated: ['Dihitung', ''], reviewed: ['Ditinjau', ''], approved: ['Disetujui', 'ok'], locked: ['Dikunci', 'ok'], paid: ['Dibayar', 'ok'], void: ['Dibatalkan', 'bad'] },
};
