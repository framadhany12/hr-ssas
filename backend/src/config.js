import 'dotenv/config';

const required = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Variabel lingkungan ${name} belum diisi (lihat backend/.env.example)`);
  return v;
};

export const config = {
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  jwtSecret: () => required('JWT_SECRET'),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'hrsaas',
    app: { user: process.env.DB_APP_USER || 'hr_app', password: () => required('DB_APP_PASSWORD') },
    admin: { user: process.env.DB_ADMIN_USER || 'postgres', password: process.env.DB_ADMIN_PASSWORD || '' },
  },
};
