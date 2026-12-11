// Kebijakan jam kerja default sampai modul shift tersedia. Diatur di satu tempat agar mudah diganti.
export const WORK_START = '09:00';
export const LATE_GRACE_MINUTES = 15;
export const MAX_GPS_ACCURACY_M = 100;

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Verifikasi GPS terhadap lokasi kerja (BR-ATT-002). Kegagalan menjadi exception, bukan ditolak diam-diam. */
export function verifyGps(location, { lat, lon, accuracy_m }) {
  if (!location || location.latitude == null || location.longitude == null || !location.radius_m) {
    return { status: 'not_required', reason: null };
  }
  if (lat == null || lon == null) return { status: 'exception', reason: 'Lokasi GPS tidak dikirim' };
  if (accuracy_m != null && accuracy_m > MAX_GPS_ACCURACY_M) {
    return { status: 'exception', reason: `Akurasi GPS ${Math.round(accuracy_m)} m melebihi batas ${MAX_GPS_ACCURACY_M} m` };
  }
  const dist = distanceMeters(Number(location.latitude), Number(location.longitude), lat, lon);
  if (dist > location.radius_m) {
    return { status: 'exception', reason: `Berjarak ${Math.round(dist)} m dari ${location.name} (radius ${location.radius_m} m)` };
  }
  return { status: 'verified', reason: null };
}

/** Bangun ulang attendance_day dari event (BR-ATT-004: day hanya turunan). */
export async function rebuildDay(c, tenantId, employeeId, workDate, tz) {
  await c.query(
    `WITH agg AS (
       SELECT min(occurred_at) FILTER (WHERE event_type = 'check_in') AS first_in,
              max(occurred_at) FILTER (WHERE event_type = 'check_out') AS last_out,
              bool_or(review_status = 'pending') AS has_exception,
              count(*) AS n
       FROM attendance_event
       WHERE employee_id = $2 AND work_date = $3 AND review_status <> 'rejected')
     INSERT INTO attendance_day (tenant_id, employee_id, work_date, first_in, last_out, worked_minutes, status)
     SELECT $1, $2, $3, first_in, last_out,
            CASE WHEN first_in IS NOT NULL AND last_out > first_in
                 THEN floor(extract(epoch FROM last_out - first_in) / 60)::int ELSE 0 END,
            CASE WHEN n = 0 THEN 'absent'
                 WHEN has_exception THEN 'exception'
                 WHEN last_out IS NULL OR first_in IS NULL THEN 'incomplete'
                 WHEN (first_in AT TIME ZONE $4)::time > ($5::time + make_interval(mins => $6)) THEN 'late'
                 ELSE 'present' END
     FROM agg
     ON CONFLICT (tenant_id, employee_id, work_date) DO UPDATE
       SET first_in = EXCLUDED.first_in, last_out = EXCLUDED.last_out,
           worked_minutes = EXCLUDED.worked_minutes, status = EXCLUDED.status`,
    [tenantId, employeeId, workDate, tz, WORK_START, LATE_GRACE_MINUTES],
  );
}
