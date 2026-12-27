import { useCallback, useEffect, useState } from "react";
import type { DeviceSummary } from "@ai-canvas-cloud/contracts";
import {
  Laptop,
  Loader2,
  RefreshCw,
  Smartphone,
  Tablet,
  Trash2,
} from "lucide-react";
import { fetchAuthDevices, removeAuthDevice } from "./api";
import {
  formatAbsoluteTime,
  formatRelativeTime,
  getDevicePresentation,
} from "./devicePresentation";
import { useAuthStore } from "./useAuthStore";
import {
  SettingsGroup,
  SettingsEmpty,
} from "@/components/toolbar/SettingsLayout";
import { SettingsConfirm } from "@/components/toolbar/SettingsSubdialog";
import { themeClasses } from "@/styles/themeClasses";

export function DeviceSettingsPanel() {
  const session = useAuthStore((state) => state.session);
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [isLoadingDevices, setIsLoadingDevices] = useState(false);
  const [toRemove, setToRemove] = useState<DeviceSummary | null>(null);
  const [removingDeviceId, setRemovingDeviceId] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    setIsLoadingDevices(true);
    setDevicesError(null);

    try {
      const response = await fetchAuthDevices();
      setDevices(
        [...response.devices].sort(
          (a, b) =>
            Number(b.current) - Number(a.current) ||
            Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt),
        ),
      );
    } catch (error) {
      setDevicesError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    if (session) {
      void loadDevices();
    }
  }, [loadDevices, session]);

  if (!session) {
    return null;
  }

  const handleRemoveDevice = async (deviceId: string) => {
    setRemovingDeviceId(deviceId);
    setDevicesError(null);

    try {
      await removeAuthDevice(deviceId);
      setDevices((current) => current.filter((item) => item.id !== deviceId));
    } catch (error) {
      setDevicesError(error instanceof Error ? error.message : String(error));
    } finally {
      setRemovingDeviceId(null);
    }
  };

  const current = devices.filter((item) => item.current);
  const history = devices.filter((item) => !item.current);
  function renderDevice(item: DeviceSummary) {
    const device = getDevicePresentation(item.deviceLabel);
    const DeviceIcon =
      device.formFactor === "tablet"
        ? Tablet
        : device.formFactor === "mobile"
          ? Smartphone
          : Laptop;
    const isRemoving = removingDeviceId === item.id;

    return (
      <article key={item.id} className="flex items-start gap-3 py-4">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] ${item.current ? "bg-[var(--accent-violet-soft)] text-[var(--sc-highlight)]" : "bg-[var(--control-bg-hover)] text-[var(--text-secondary)]"}`}
        >
          <DeviceIcon className="h-4 w-4" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pr-1">
            <strong
              className={`min-w-0 truncate text-[13px] font-semibold ${themeClasses.textPrimary}`}
            >
              {device.os === "未知系统" && device.browser === "未知浏览器"
                ? device.title
                : device.browser + " · " + device.os}
            </strong>
            {item.current ? <span className="sc-tag">本机</span> : null}
          </div>

          <div
            className={`mt-1 space-y-0.5 text-xs leading-5 ${themeClasses.textMuted}`}
          >
            <p>
              最近活跃{" "}
              <time
                dateTime={item.lastSeenAt}
                title={formatAbsoluteTime(item.lastSeenAt)}
              >
                {formatRelativeTime(item.lastSeenAt)}
              </time>
            </p>
            <details>
              <summary className="w-fit cursor-pointer">设备详情</summary>
              <p>首次登录 {formatAbsoluteTime(item.firstSeenAt)}</p>
              <p>上次活跃 {formatAbsoluteTime(item.lastSeenAt)}</p>
              {device.userAgent && (
                <p className="break-all">{device.userAgent}</p>
              )}
            </details>
          </div>
        </div>

        {!item.current ? (
          <button
            type="button"
            disabled={!!removingDeviceId || isLoadingDevices}
            onClick={() => setToRemove(item)}
            aria-label={`移除 ${device.title}`}
            className="sc-button hover:text-red-500"
          >
            {isRemoving ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="h-3 w-3" />
            )}
            移除
          </button>
        ) : null}
      </article>
    );
  }
  return (
    <>
      <SettingsGroup
        title="当前设备"
        action={
          <button
            type="button"
            className="sc-icon"
            onClick={() => void loadDevices()}
            disabled={isLoadingDevices || !!removingDeviceId}
            aria-label="刷新设备列表"
            title="刷新设备列表"
          >
            <RefreshCw
              size={15}
              className={isLoadingDevices ? "animate-spin" : ""}
            />
          </button>
        }
      >
        {devicesError && (
          <p className="sc-error" role="alert">
            {devicesError}
          </p>
        )}
        {current.length ? (
          current.map(renderDevice)
        ) : (
          <SettingsEmpty>
            {isLoadingDevices ? "正在读取设备…" : "暂无当前设备信息"}
          </SettingsEmpty>
        )}
      </SettingsGroup>
      <SettingsGroup title={`其他登录设备 · ${history.length}`}>
        <p className="sc-hint">
          按最近活跃时间排列。移除只会删除历史记录，设备仍可重新登录。
        </p>
        <div className="divide-y divide-[var(--border-subtle)]">
          {history.map(renderDevice)}
        </div>
        {!isLoadingDevices && !history.length && !devicesError && (
          <SettingsEmpty>暂无其他设备的登录记录</SettingsEmpty>
        )}
      </SettingsGroup>
      {toRemove && (
        <SettingsConfirm
          title="移除设备记录"
          danger
          action="移除"
          onClose={() => setToRemove(null)}
          onConfirm={() => {
            void handleRemoveDevice(toRemove.id);
            setToRemove(null);
          }}
        >
          移除 {getDevicePresentation(toRemove.deviceLabel).title}{" "}
          的登录记录？该设备的登录权限保持不变。
        </SettingsConfirm>
      )}
    </>
  );
}
