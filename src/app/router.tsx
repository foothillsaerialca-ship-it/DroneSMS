/**
 * File purpose: Defines public and protected application routes and the landing-page entry experience.
 * Fallback/error behavior: optional data uses module-defined defaults; service and browser failures are surfaced to callers or page error state.
 * Known issues: see docs/documentation.md for audit findings that affect this module or its verification path.
 */
import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './frontend/shell';
import { DashboardPage } from './frontend/features/dashboard/pages/dashboard-page';
import { JobsPage } from './frontend/features/jobs/pages/jobs-page';
import { NewJobPage } from './frontend/features/jobs/pages/new-job-page';
import { NewProposalPage } from './frontend/features/jobs/pages/new-proposal-page';
import { JobDetailPage } from './frontend/features/jobs/pages/job-detail-page';
import { JobFileHubPage } from './frontend/features/jobs/pages/job-file-hub-page';
import { JobHazardAnalysisPage } from './frontend/features/jobs/pages/job-hazard-analysis-page';
import { PreflightChecklistPage } from './frontend/features/preflight/pages/preflight-checklist-page';
import { SiteBriefPage } from './frontend/features/site-intel/pages/site-brief-page';
import { PersonnelPage } from './frontend/features/personnel/pages/personnel-page';
import { EquipmentRecordPage } from './frontend/features/equipment/pages/equipment-record-page';
import { CompliancePage } from './frontend/features/compliance/pages/compliance-page';
import { PersonnelRecordPage } from './frontend/features/personnel/pages/personnel-record-page';
import { EquipmentPage } from './frontend/features/equipment/pages/equipment-page';
import { BetaWelcomePage } from './frontend/features/auth/pages/beta-welcome-page';
import { RegisterPage } from './frontend/features/auth/pages/register-page';
import { CompanyOnboardingPage } from './frontend/features/auth/pages/company-onboarding-page';
import { SettingsPage } from './frontend/features/settings/pages/settings-page';
import { AccountSettingsPage } from './frontend/features/settings/pages/account-settings-page';
import { SmsPage } from './frontend/features/sms/pages/sms-page';
import { MocRegisterPage } from './frontend/features/sms/pages/moc-register-page';
import { SafetyReportPage } from './frontend/features/sms/pages/safety-report-page';
import { CorrectiveActionsPage } from './frontend/features/sms/pages/corrective-actions-page';
import { MocDetailPage } from './frontend/features/sms/pages/moc-detail-page';
import { SafetyPerformancePage } from './frontend/features/sms/pages/safety-performance-page';
import { SafetyBulletinsPage } from './frontend/features/sms/pages/safety-bulletins-page';
import { InternalAuditsPage } from './frontend/features/sms/pages/internal-audits-page';
import { SafetyMeetingsPage } from './frontend/features/sms/pages/safety-meetings-page';
import { ReportsPage } from './frontend/features/reports/pages/reports-page';
import { AboutPage } from './frontend/features/information/team';
import { ProtectedRoute } from './frontend/features/auth/components/protected-route';
import { PublicAuthLayout } from './frontend/features/auth/components/public-auth-layout';
import { ForgotPasswordPage } from './frontend/features/auth/pages/forgot-password-page';
import { ResetPasswordPage } from './frontend/features/auth/pages/reset-password-page';
import { AuthCallbackPage } from './frontend/features/auth/pages/auth-callback-page';
import { CrewBriefingAcknowledgmentPage } from './frontend/features/jobs/pages/crew-briefing-acknowledgment-page';
import { PageFooterLayout } from './frontend/components/page-footer-layout';
import { AdminRoute } from './frontend/features/admin/components/admin-route';

// Loaded on demand so the admin page is only downloaded when an admin opens it.
const AdminPage = lazy(() => import('./frontend/features/admin/pages/admin-page'));

/**
 * Implements app router for this module.
 * Fallback/error behavior: Invalid state is handled by the surrounding validation/error path; unexpected failures propagate to the caller.
 */
export function AppRouter() {
  return (
    <Routes>
      <Route element={<PublicAuthLayout />}>
        <Route index element={<BetaWelcomePage />} />
        <Route path="/login" element={<BetaWelcomePage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
      </Route>
      <Route element={<PageFooterLayout />}>
        <Route path="/crew-briefing/acknowledge" element={<CrewBriefingAcknowledgmentPage />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/onboarding/company" element={<CompanyOnboardingPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/jobs" element={<JobsPage />} />
          <Route path="/proposals" element={<JobsPage mode="proposals" />} />
          <Route path="/jobs/new" element={<NewJobPage />} />
          <Route path="/proposals/new" element={<NewProposalPage />} />
          <Route path="/proposals/:proposalId/edit" element={<NewProposalPage />} />
          <Route path="/jobs/:jobId" element={<JobDetailPage />} />
          <Route path="/jobs/:jobId/hub" element={<JobFileHubPage />} />
          <Route path="/jobs/:jobId/templates/jha" element={<JobHazardAnalysisPage />} />
          <Route path="/jobs/:jobId/templates/preflight" element={<PreflightChecklistPage />} />
          <Route path="/jobs/:jobId/site-intel" element={<SiteBriefPage />} />
          <Route path="/personnel" element={<PersonnelPage />} />
          <Route path="/personnel/:personnelId" element={<PersonnelRecordPage />} />
          <Route path="/equipment" element={<EquipmentPage />} />
          <Route path="/equipment/:equipmentId" element={<EquipmentRecordPage />} />
          <Route path="/compliance" element={<CompliancePage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/settings" element={<Navigate to="/settings/organization" replace />} />
          <Route path="/settings/account" element={<AccountSettingsPage />} />
          <Route path="/settings/organization" element={<SettingsPage />} />
          <Route path="/sms" element={<SmsPage />} />
          <Route path="/sms/report" element={<SafetyReportPage />} />
          <Route path="/sms/actions" element={<CorrectiveActionsPage />} />
          <Route path="/sms/moc" element={<MocRegisterPage />} />
          <Route path="/sms/performance" element={<SafetyPerformancePage />} />
          <Route path="/sms/bulletins" element={<SafetyBulletinsPage />} />
          <Route path="/sms/audits" element={<InternalAuditsPage />} />
          <Route path="/sms/meetings" element={<SafetyMeetingsPage />} />
          <Route path="/sms/moc/:mocId" element={<MocDetailPage />} />
        </Route>
      </Route>

      <Route element={<AdminRoute />}>
        <Route element={<AppShell />}>
          <Route
            path="/admin"
            element={
              <Suspense fallback={<p className="text-sm text-slate-600">Loading admin tools...</p>}>
                <AdminPage />
              </Suspense>
            }
          />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
