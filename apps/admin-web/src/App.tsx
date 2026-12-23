import { lazy, Suspense, useEffect, useState } from "react";
import type {
  AdminLoginResponse,
  AdminSessionResponse,
} from "@ai-canvas-cloud/contracts";
import { Spin } from "antd";
import { adminApi } from "./api";
import { setAdminIdentity } from "./refine";

const LoginScreen = lazy(() =>
  import("./LoginScreen").then((module) => ({ default: module.LoginScreen })),
);
const AdminConsole = lazy(() => import("./AdminConsole"));

type Flow = "loading" | "login" | "app";

export function AdminApp() {
  const [flow, setFlow] = useState<Flow>("loading");
  const [session, setSession] = useState<AdminSessionResponse | null>(null);

  useEffect(() => {
    let active = true;
    void adminApi
      .session()
      .then((value) => {
        if (!active) return;
        setSession(value);
        setAdminIdentity(value);
        setFlow("app");
      })
      .catch(() => {
        if (active) setFlow("login");
      });
    return () => {
      active = false;
    };
  }, []);

  async function logout() {
    await adminApi.logout().catch(() => undefined);
    setSession(null);
    setAdminIdentity(null);
    setFlow("login");
  }

  function loginComplete(response: AdminLoginResponse) {
    setSession(response.session);
    setAdminIdentity(response.session);
    setFlow("app");
  }

  const loadingScreen = (
    <div className="admin-loading-screen">
      <Spin size="large" />
      <span>正在连接管理服务</span>
    </div>
  );
  if (flow === "loading") return loadingScreen;
  return (
    <Suspense fallback={loadingScreen}>
      {flow === "login" || !session ? (
        <LoginScreen onComplete={loginComplete} />
      ) : (
        <AdminConsole
          session={session}
          onSessionUpdated={(value) => {
            setSession(value);
            setAdminIdentity(value);
          }}
          onLogout={() => void logout()}
        />
      )}
    </Suspense>
  );
}
