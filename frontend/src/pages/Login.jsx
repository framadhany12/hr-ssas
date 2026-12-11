import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { Button, Field } from '../components/ui.jsx';
import { fieldErrors } from '../api.js';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fe, setFe] = useState({});

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(''); setFe({});
    try { await login(email.trim(), password); } catch (err) { setError(err.message); setFe(fieldErrors(err)); } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <div className="login-side">
        <div className="brand" style={{ padding: 0 }}>
          <span className="brand-mark" style={{ background: '#fff' }} aria-hidden="true"><Icon name="people" size={18} stroke="#2563eb" /></span>
          HR SaaS Platform
        </div>
        <div style={{ display: 'grid', gap: 18 }}>
          <div className="accent" aria-hidden="true" />
          <h1>Karyawan, absensi, dan gaji di satu tempat.</h1>
          <p>Data tiap perusahaan terpisah di level database. Setiap perubahan penting tercatat di audit trail.</p>
        </div>
        <p style={{ fontSize: 13 }}>Masuk dengan akun yang diberikan HR Admin perusahaan Anda.</p>
      </div>
      <div className="login-form">
        <form onSubmit={submit} noValidate>
          <div><h1 style={{ fontSize: 24 }}>Masuk</h1><p className="muted">Gunakan email kerja Anda.</p></div>
          {error && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{error}</strong></div>}
          <Field label="Email" error={fe.email}>{(p) => <input {...p} className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" required />}</Field>
          <Field label="Password" error={fe.password}>{(p) => <input {...p} className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
          <Button variant="primary" type="submit" disabled={busy || !email || !password}>{busy ? 'Memeriksa...' : 'Masuk'}</Button>
          {import.meta.env.DEV && (
            <div className="demo-box">
              Akun demo (hanya mode pengembangan), password <code>Demo12345!</code>:{' '}
              {['admin@contoh.co.id', 'manager@contoh.co.id', 'karyawan@contoh.co.id'].map((m) => (
                <span key={m}><button type="button" onClick={() => { setEmail(m); setPassword('Demo12345!'); }}>{m.split('@')[0]}</button>{' '}</span>
              ))}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
