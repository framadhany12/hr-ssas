export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
export const badRequest = (m, d) => new HttpError(400, m, d);
export const unauthorized = (m = 'Sesi tidak valid, silakan masuk lagi') => new HttpError(401, m);
export const forbidden = (m = 'Anda tidak punya izin untuk tindakan ini') => new HttpError(403, m);
export const notFound = (m = 'Data tidak ditemukan') => new HttpError(404, m);
export const conflict = (m) => new HttpError(409, m);

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Terjemahkan error PostgreSQL ke respons yang bisa dipahami pengguna.
export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  if (err?.name === 'ZodError') {
    return res.status(422).json({
      error: 'Data yang dikirim belum valid',
      details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  const map = {
    '23505': [409, 'Data dengan nilai yang sama sudah ada'],
    '23P01': [409, 'Rentang tanggal bertabrakan dengan data yang sudah ada'],
    '23514': [422, 'Nilai tidak memenuhi aturan data'],
    '23503': [409, 'Data terkait tidak ditemukan atau masih dipakai'],
    '23502': [422, 'Ada kolom wajib yang kosong'],
    '55000': [409, 'Data ini terkunci dan tidak dapat diubah'],
    '42501': [403, 'Akses ditolak oleh kebijakan keamanan data'],
  };
  const hit = err?.code && map[err.code];
  if (hit) return res.status(hit[0]).json({ error: hit[1], detail: err.detail || err.message });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan di server' });
}
