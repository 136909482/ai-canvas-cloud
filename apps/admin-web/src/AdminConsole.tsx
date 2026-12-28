import { lazy, Suspense } from "react";
import type { AdminSessionResponse } from "@ai-canvas-cloud/contracts";
import { Refine } from "@refinedev/core";
import { HashRouter, Navigate, Route, Routes } from "react-router";
import { AdminShell } from "./AdminShell";
import { ViewSkeleton } from "./components";
import { navigationForRole, type AdminView } from "./navigation";
import {
  adminAccessControlProvider,
  adminAuthProvider,
  adminDataProvider,
} from "./refine";

const DashboardView = lazy(() =>
  import("./DashboardView").then((module) => ({
    default: module.DashboardView,
  })),
);
const AnnouncementsView = lazy(() =>
  import("./AnnouncementsView").then((module) => ({
    default: module.AnnouncementsView,
  })),
);
const CommunityModerationView = lazy(() =>
  import("./CommunityModerationView").then((module) => ({
    default: module.CommunityModerationView,
  })),
);
const UsersView = lazy(() =>
  import("./UsersView").then((module) => ({ default: module.UsersView })),
);
const SiteConfigView = lazy(() =>
  import("./SiteConfigView").then((module) => ({
    default: module.SiteConfigView,
  })),
);
const OfficialTaskLog = lazy(() => import("./OfficialTaskLog"));
const OfficialGenerationView = lazy(() =>
  import("./OfficialGenerationView").then((module) => ({
    default: module.OfficialGenerationView,
  })),
);
const SmtpSettingsView = lazy(() =>
  import("./SmtpSettingsView").then((module) => ({
    default: module.SmtpSettingsView,
  })),
);
const ObjectStorageSettingsView = lazy(() =>
  import("./ObjectStorageSettingsView").then((module) => ({
    default: module.ObjectStorageSettingsView,
  })),
);
const SecurityView = lazy(() =>
  import("./SecurityView").then((module) => ({ default: module.SecurityView })),
);
const AuditView = lazy(() =>
  import("./AuditView").then((module) => ({ default: module.AuditView })),
);
const SystemUpdateView = lazy(() =>
  import("./SystemUpdateView").then((module) => ({
    default: module.SystemUpdateView,
  })),
);

export default function AdminConsole({
  session,
  onSessionUpdated,
  onLogout,
}: {
  session: AdminSessionResponse;
  onSessionUpdated: (session: AdminSessionResponse) => void;
  onLogout: () => void;
}) {
  const pages = {
    dashboard: <DashboardView />,
    announcements: <AnnouncementsView />,
    community: <CommunityModerationView />,
    security: (
      <SecurityView session={session} onSessionUpdated={onSessionUpdated} />
    ),
    users: <UsersView />,
    site: <SiteConfigView />,
    "official-generation": (
      <OfficialGenerationView view="official-generation" />
    ),
    "image-tasks": <OfficialTaskLog />,
    providers: <OfficialGenerationView view="providers" />,
    credits: <OfficialGenerationView view="credits" />,
    codes: <OfficialGenerationView view="codes" />,
    smtp: <SmtpSettingsView />,
    storage: <ObjectStorageSettingsView />,
    updates: <SystemUpdateView />,
    audit: <AuditView />,
  } satisfies Record<AdminView, React.ReactNode>;

  return (
    <Refine
      dataProvider={adminDataProvider}
      authProvider={adminAuthProvider}
      accessControlProvider={adminAccessControlProvider}
      resources={[
        { name: "dashboard", list: "/dashboard" },
        { name: "audit-events", list: "/audit-events" },
        { name: "users", list: "/users" },
        { name: "site-config", list: "/site-config" },
      ]}
      options={{
        reactQuery: {
          clientConfig: { defaultOptions: { queries: { retry: false } } },
        },
      }}
    >
      <HashRouter>
        <AdminShell session={session} onLogout={onLogout}>
          <Suspense fallback={<ViewSkeleton />}>
            <Routes>
              {navigationForRole(session.admin.role).map(({ key, path }) => (
                <Route
                  key={key}
                  path={key === "users" ? `${path}/:userId?` : path}
                  element={pages[key]}
                />
              ))}
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Suspense>
        </AdminShell>
      </HashRouter>
    </Refine>
  );
}
