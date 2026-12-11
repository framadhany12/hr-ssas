import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { EmptyState, Loading } from './components/ui.jsx';
import Attendance from './pages/Attendance.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Employees from './pages/Employees.jsx';
import Leave from './pages/Leave.jsx';
import Login from './pages/Login.jsx';
import Org from './pages/Org.jsx';
import Payroll from './pages/Payroll.jsx';
import Settings from './pages/Settings.jsx';

function Guard({ allow, children }) {
  const auth = useAuth();
  if (allow && !allow(auth)) {
    return <EmptyState title="Anda tidak punya akses ke halaman ini">Hubungi HR Admin bila Anda membutuhkannya.</EmptyState>;
  }
  return children;
}

export default function App() {
  const auth = useAuth();
  if (!auth.ready) return <div style={{ padding: 32 }}><Loading label="Memeriksa sesi" /></div>;
  if (!auth.user) return <Routes><Route path="*" element={<Login />} /></Routes>;

  const home = auth.can('employee.read') ? <Dashboard /> : <Navigate to="/attendance" replace />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={home} />
        <Route path="employees" element={<Guard allow={(a) => a.can('employee.read')}><Employees /></Guard>} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="leave" element={<Leave />} />
        <Route path="payroll" element={<Guard allow={(a) => a.user.entitlements?.payroll && a.canAny('payroll.read', 'payroll.run', 'payslip.self')}><Payroll /></Guard>} />
        <Route path="org" element={<Guard allow={(a) => a.can('employee.read')}><Org /></Guard>} />
        <Route path="settings" element={<Guard allow={(a) => a.canAny('settings.manage', 'audit.read')}><Settings /></Guard>} />
        <Route path="*" element={<EmptyState title="Halaman tidak ditemukan">Periksa alamat atau pilih menu di samping.</EmptyState>} />
      </Route>
    </Routes>
  );
}
