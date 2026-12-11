import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import Icon from './Icon.jsx';
import { Avatar } from './ui.jsx';

// Hanya halaman yang benar-benar ada. Performance dan Recruitment di gambar template tidak ada di dokumen PRD.
const NAV = [
  { to: '/', label: 'Dashboard', icon: 'dashboard', show: (a) => a.can('employee.read') },
  { to: '/employees', label: 'Karyawan', icon: 'people', show: (a) => a.can('employee.read') },
  { to: '/attendance', label: 'Absensi', icon: 'clock', show: () => true },
  { to: '/leave', label: 'Cuti', icon: 'leave', show: () => true },
  { to: '/payroll', label: 'Payroll', icon: 'wallet', show: (a) => a.canAny('payroll.read', 'payroll.run', 'payslip.self') && a.user.entitlements?.payroll },
  { to: '/org', label: 'Organisasi', icon: 'org', show: (a) => a.can('employee.read') },
  { to: '/settings', label: 'Pengaturan', icon: 'gear', show: (a) => a.canAny('settings.manage', 'audit.read') },
];

export default function Layout() {
  const auth = useAuth();
  const { user, logout } = auth;
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const menuBtn = useRef(null);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => { if (e.key === 'Escape') { setOpen(false); menuBtn.current?.focus(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);

  const role = user.roles.includes('hr_admin') ? 'HR Admin' : user.roles.includes('manager') ? 'Manager' : 'Karyawan';
  return (
    <div className="shell">
      <a className="skip" href="#isi">Lewati ke konten</a>
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Navigasi utama">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><Icon name="people" size={18} stroke="#fff" /></span>
          <span>HR SaaS</span>
        </div>
        <nav className="nav">
          {NAV.filter((n) => n.show(auth)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}>
              <Icon name={n.icon} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <strong style={{ color: 'var(--ink)' }}>{user.tenant.name}</strong><br />
          {user.tenant.status === 'trial' ? 'Masa percobaan' : user.tenant.status === 'active' ? 'Langganan aktif' : `Status: ${user.tenant.status}`}
        </div>
      </aside>
      <div className={`scrim ${open ? 'open' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="main">
        <header className="topbar">
          <button type="button" ref={menuBtn} className="btn menu-btn" onClick={() => setOpen(true)} aria-expanded={open}>
            <Icon name="menu" size={18} /> Menu
          </button>
          <div className="grow" />
          <div className="who">
            <Avatar name={user.fullName} />
            <div className="who-text"><strong>{user.fullName}</strong><span>{role}</span></div>
          </div>
          <button type="button" className="btn sm" onClick={logout}><Icon name="logout" size={16} /> Keluar</button>
        </header>
        {['suspended', 'closed'].includes(user.tenant.status) && (
          <div role="alert" style={{ background: 'var(--warn-soft)', color: 'var(--warn)', padding: '10px var(--gut)', fontWeight: 700 }}>
            Langganan {user.tenant.status}. Data tetap bisa dibaca dan diekspor, tetapi perubahan dinonaktifkan.
          </div>
        )}
        <main id="isi" className="content" tabIndex={-1}><Outlet /></main>
      </div>
    </div>
  );
}
