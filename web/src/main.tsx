import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import '@integrata/ui/styles.css';
import '@integrata/ui/roles.css';
import '@integrata/ui/stats.css';
import { ToastProvider, setLocale, setProduct } from '@integrata/ui';
import './app.css';
import { RequireMe, SessionProvider } from './lib/session';
import { Shell } from './Shell';
import { AcceptInvite, SignIn, SignUp, TwoStep } from './pages/Public';
import { Documents } from './pages/Documents';
import { Account } from './pages/Account';
import { Users } from './pages/admin/Users';
import { Roles } from './pages/admin/Roles';
import { SignInSettings, WorkspaceSettings } from './pages/admin/Workspace';
import { Plan } from './pages/admin/Plan';
import { Audit } from './pages/admin/Audit';
import { PlatformAudit, PlatformProvider, PlatformShell, PlatformSignIn, Plans, WorkspaceDetail, Workspaces } from './pages/platform/Platform';

setProduct('documents');
setLocale({ locale: 'en-IN', currency: 'INR', country: 'IN' });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/platform/*" element={<PlatformProvider><Routes>
            <Route path="sign-in" element={<PlatformSignIn />} />
            <Route element={<PlatformShell />}>
              <Route path="workspaces" element={<Workspaces />} />
              <Route path="workspaces/:id" element={<WorkspaceDetail />} />
              <Route path="plans" element={<Plans />} />
              <Route path="audit" element={<PlatformAudit />} />
              <Route path="*" element={<Navigate to="/platform/workspaces" replace />} />
            </Route>
          </Routes></PlatformProvider>} />
          <Route path="*" element={<SessionProvider><Routes>
            <Route path="/sign-in" element={<SignIn />} />
            <Route path="/sign-up" element={<SignUp />} />
            <Route path="/two-step" element={<TwoStep />} />
            <Route path="/invite/:token" element={<AcceptInvite />} />
            <Route element={<RequireMe><Shell /></RequireMe>}>
              <Route path="/documents" element={<Documents />} />
              <Route path="/account" element={<Account />} />
              <Route path="/admin/users" element={<Users />} />
              <Route path="/admin/roles" element={<Roles />} />
              <Route path="/admin/workspace" element={<WorkspaceSettings />} />
              <Route path="/admin/sign-in" element={<SignInSettings />} />
              <Route path="/admin/plan" element={<Plan />} />
              <Route path="/admin/audit" element={<Audit />} />
            </Route>
            <Route path="*" element={<Navigate to="/documents" replace />} />
          </Routes></SessionProvider>} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>,
);
