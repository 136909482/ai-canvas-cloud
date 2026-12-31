import {
  lazy,
  Suspense,
  type ReactNode,
  useState,
  useRef,
  useEffect,
  useCallback,
} from "react";
import {
  ArrowLeft,
  ChevronRight,
  LoaderCircle,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { AuthSessionResponse } from "@ai-canvas-cloud/contracts";
import { useAuthStore } from "@/features/auth/useAuthStore";
import { CommunitySkeleton } from "@/features/community/CommunitySkeleton";
import { HomeHeader } from "./HomeHeader";
import { HomeHero, HomeBackground } from "./HomeHero";
import { HomeProjects } from "./HomeProjects";
import { HomeFooter } from "./HomeFooter";
import { InspirationDetail, InspirationGallery } from "./InspirationGallery";
import type { useHomeSite } from "./useHomeSite";
import { createHomeProject, type HomeAction, type Launch } from "./homeActions";
import type { HomeExample } from "./homeExamples";
import s from "./HomePage.module.css";

const CommunityBrowsePage = lazy(async () => {
  try {
    const module = await import("@/features/community/CommunityBrowsePage");
    return { default: module.CommunityBrowsePage };
  } catch {
    return { default: CommunityLoadError };
  }
});

function CommunityLoadError() {
  return (
    <div className={s.status} role="alert">
      社区页面加载失败
      <button onClick={() => location.reload()}>刷新页面</button>
    </div>
  );
}

type View = "home" | "projects" | "gallery" | "recent" | "community";
function initialView(): View {
  if (location.pathname === "/community") return "community";
  if (location.hash === "#projects") return "projects";
  if (location.hash === "#gallery") return "gallery";
  if (location.hash === "#recent") return "recent";
  return "home";
}

export function HomePage({
  site,
  authOpen,
  session,
  login,
  resume,
  consumed,
}: {
  site: ReturnType<typeof useHomeSite>;
  authOpen: boolean;
  session: AuthSessionResponse | null;
  login: (action?: HomeAction) => void;
  resume: HomeAction | null;
  consumed: () => void;
}) {
  const [view, setView] = useState(initialView);
  const [batch, setBatch] = useState(0);
  const [detail, setDetail] = useState<HomeExample | "cover" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ id: string; action: Launch } | null>(
    null,
  );
  const creating = useRef<AbortController | null>(null);
  const full = view === "projects" || view === "gallery";
  const projects = view === "projects" || view === "recent";
  const navigate = useCallback((next: View) => {
    const url =
      next === "community" ? "/community" : next === "home" ? "/" : "/#" + next;
    if (location.pathname + location.hash !== url)
      history.pushState(null, "", url);
    setView(next);
    if (next !== "recent") window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const pop = () => {
      const next = initialView();
      if (next === "community" && !useAuthStore.getState().session) {
        // Re-enter the login gate for a history entry left by an earlier session.
        location.reload();
        return;
      }
      setView(next);
      setDetail(null);
    };
    const restore = (event: PageTransitionEvent) => {
      // A restored tab can still hold a previous account or an in-flight create.
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", restore);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("popstate", pop);
      creating.current?.abort();
    };
  }, []);
  const create = useCallback(
    async (action: Launch, id: string) => {
      if (!session || creating.current) return;
      const controller = new AbortController();
      creating.current = controller;
      setBusy(true);
      setFailed(null);
      try {
        const url = await createHomeProject(
          id,
          action,
          session,
          controller.signal,
        );
        const now = useAuthStore.getState().session;
        if (
          !controller.signal.aborted &&
          session.user.id === now?.user.id &&
          session.workspace.id === now.workspace.id
        )
          location.assign(url);
      } catch {
        if (controller.signal.aborted) return;
        setFailed({ id, action });
        creating.current = null;
        setBusy(false);
      }
    },
    [session],
  );

  const act = useCallback(
    (action: HomeAction) => {
      if (creating.current) return;
      if (!session) {
        login(action);
        return;
      }
      switch (action.kind) {
        case "community":
        case "projects":
        case "recent":
          navigate(action.kind);
          return;
        default:
          void create(action, crypto.randomUUID());
      }
    },
    [session, login, create, navigate],
  );
  useEffect(() => {
    if (!session || !resume) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        consumed();
        act(resume);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session, resume, consumed, act]);
  const blank = () => act({ kind: "blank" });
  const list = () => act({ kind: "projects" });
  const home = () => navigate("home");
  const community = view === "community" && !!session;
  const renderLead = (management?: ReactNode) => (
    <div className={s.lead}>
      {full ? (
        <>
          <button className={s.back} onClick={home} aria-label="返回首页">
            <ArrowLeft />
            <span>返回首页</span>
          </button>
          <h2>{projects ? "我的项目" : "精选灵感"}</h2>
        </>
      ) : (
        <div className={s.tabs} role="group" aria-label="作品与项目切换">
          <button aria-pressed={!projects} onClick={() => navigate("home")}>
            精选灵感
          </button>
          <button
            aria-pressed={projects}
            onClick={() => act({ kind: "recent" })}
          >
            最近项目
          </button>
        </div>
      )}
      <div className={s.trail}>
        {management}
        {full ? (
          <button className={s.create} disabled={busy} onClick={blank}>
            <Plus />
            新建画布
          </button>
        ) : (
          <>
            {!projects && (
              <button
                className={s.swap}
                aria-label="换一组作品"
                onClick={() => setBatch(1 - batch)}
              >
                <RefreshCw />
                <span>换一组</span>
              </button>
            )}
            <button
              className={s.more}
              onClick={projects ? list : () => navigate("gallery")}
            >
              查看全部
              <ChevronRight />
            </button>
          </>
        )}
      </div>
    </div>
  );
  return (
    <main
      className={s.home}
      inert={authOpen}
      data-mode={site.dark ? "dark" : "light"}
      data-view={full || community ? view : "home"}
    >
      {!community && <HomeBackground dark={site.dark} />}
      <HomeHeader
        {...site}
        session={session}
        active={
          community ? "community" : view === "projects" ? "projects" : "home"
        }
        home={home}
        act={act}
        login={() => login()}
      />
      {community ? (
        <div className={s.shell}>
          <Suspense fallback={<CommunitySkeleton goHome={home} />}>
            <CommunityBrowsePage goHome={home} />
          </Suspense>
        </div>
      ) : (
        <div className={s.shell}>
          {!full && (
            <HomeHero
              home={site.config.home}
              create={act}
              busy={busy}
              projects={list}
              cover={() => setDetail("cover")}
            />
          )}
          {(busy || failed) && (
            <div role={busy ? "status" : "alert"} className={s.notice}>
              {busy ? (
                <>
                  <LoaderCircle className={s.spin} />
                  正在创建画布…
                </>
              ) : (
                failed && (
                  <>
                    创建未完成
                    <button
                      onClick={() => void create(failed.action, failed.id)}
                    >
                      重试
                    </button>
                    <button onClick={() => setFailed(null)}>取消</button>
                  </>
                )
              )}
            </div>
          )}
          <section className={s.collection} aria-label="作品与项目">
            {projects && session ? (
              <HomeProjects
                key={`${session.user.id}:${session.workspace.id}:${session.workspace.role}:${view}`}
                session={session}
                full={full}
                create={blank}
                busy={busy}
                renderLead={renderLead}
              />
            ) : (
              <>
                {renderLead()}
                {projects ? (
                  <div className={s.status}>
                    <button
                      onClick={() =>
                        login({
                          kind: view === "projects" ? "projects" : "recent",
                        })
                      }
                    >
                      登录后查看项目
                    </button>
                  </div>
                ) : (
                  <InspirationGallery
                    all={full}
                    batch={batch}
                    open={setDetail}
                  />
                )}
              </>
            )}
          </section>
          <HomeFooter config={site.config} />
        </div>
      )}
      {detail && (
        <InspirationDetail
          item={detail}
          dark={site.dark}
          close={() => setDetail(null)}
          create={(item) => {
            setDetail(null);
            act({ kind: "example", id: item.id });
          }}
        />
      )}
    </main>
  );
}
