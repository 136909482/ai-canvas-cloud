import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { DraftProviderProfile } from "@/components/toolbar/settingsModel";
import { validateProviderProfileDraft } from "./providerConfig";
import { ProviderModelsDiscoveryController } from "./providerModelDiscovery";

type TestState = {
  phase: "idle" | "pending" | "success" | "error";
  message: string;
};
const idle: TestState = {
  phase: "idle",
  message: "仅检查模型列表接口，不会发起生成任务。",
};

export function ProviderConnectionTest({
  draft,
}: {
  draft: DraftProviderProfile;
}) {
  const [result, setResult] = useState<TestState>(idle);
  const discovery = useRef(new ProviderModelsDiscoveryController());
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(idle);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [draft.id, draft.apiKey, draft.baseUrl]);

  async function test() {
    if (request.current) return;
    const diagnostic = validateProviderProfileDraft(draft, draft.apiKey);
    if (diagnostic) {
      setResult({ phase: "error", message: diagnostic.message });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setResult({ phase: "pending", message: "正在检查接口和凭据…" });
    try {
      const response = await discovery.current.discover({
        providerProfileId: draft.id,
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setResult(
        response.ok
          ? { phase: "success", message: "连接成功，模型列表接口可用。" }
          : { phase: "error", message: response.error.message },
      );
    } catch {
      if (!controller.signal.aborted)
        setResult({ phase: "error", message: "连接失败，请检查地址和网络。" });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <span
        role="status"
        className={`text-xs leading-5 ${result.phase === "success" ? "text-[var(--sc-ok)]" : result.phase === "error" ? "text-red-500" : "text-[var(--text-muted)]"}`}
      >
        {result.message}
      </span>
      <button
        type="button"
        disabled={result.phase === "pending"}
        onClick={() => void test()}
        className="sc-button"
      >
        {result.phase === "pending" && (
          <LoaderCircle size={14} className="animate-spin" />
        )}
        测试连接
      </button>
    </div>
  );
}
