import { useEffect } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useApp } from './lib/ctx';
import Layout from './components/Layout';
import { Empty, FullSpinner, ToastHost } from './components/ui';
import SignIn from './pages/SignIn';
import Home from './pages/Home';
import Ads from './pages/Ads';
import Tasks from './pages/Tasks';
import Referrals from './pages/Referrals';
import Wallet from './pages/Wallet';
import Withdrawals from './pages/Withdrawals';
import Profile from './pages/Profile';
import Admin from './pages/Admin';

function ReferralLanding() {
  const { applyReferralFromUrl } = useApp();
  useEffect(() => {
    applyReferralFromUrl();
  }, [applyReferralFromUrl]);
  return <Navigate to="/" replace />;
}

function NotFound() {
  const { t } = useApp();
  return <Empty icon={<Compass className="h-5 w-5" />} title={t('common.notFound')} text={t('common.notFoundHint')} />;
}

function AppRoutes() {
  const { t } = useApp();
  return (
    <Routes>
      <Route path="/signin" element={<SignIn />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/r/:code" element={<ReferralLanding />} />
      <Route
        path="*"
        element={
          <Layout>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/ads" element={<Ads />} />
              <Route path="/tasks" element={<Tasks />} />
              <Route path="/referrals" element={<Referrals />} />
              <Route path="/wallet" element={<Wallet />} />
              <Route path="/withdraw" element={<Withdrawals />} />
              <Route path="/withdrawals" element={<Navigate to="/withdraw" replace />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Layout>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  const { booting, t } = useApp();
  if (booting) return <FullSpinner label={t('common.loading')} />;
  return (
    <>
      <AppRoutes />
      <ToastHost />
    </>
  );
}
