"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Minimize2,
  Maximize2,
  X,
  Pin,
  PinOff,
  Minus,
  Plus,
  Rows3,
  Download,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authClient } from "@/lib/auth-client";
import { sendGTMEvent } from "@next/third-parties/google";
import { useTab } from "@/components/TabContext";
import { useAppBackdrop } from "@/components/AppBackdropContext";
import { useInterviewContext } from "@/components/InterviewContextProvider";
import { SignalStrip } from "@/components/shell/SignalStrip";
import { UserMenu } from "@/components/shell/UserMenu";
import { WorkspaceTabs } from "@/components/shell/WorkspaceTabs";
import constants from "@/constant.json";
import { useRouter } from "next/navigation";

const UI_ZOOM_STORAGE_KEY = "interview-copilot-ui-zoom";
const MIN_UI_ZOOM = 0.8;
const MAX_UI_ZOOM = 1.6;
const UI_ZOOM_STEP = 0.1;

function clampUiZoom(zoomFactor: number): number {
  return Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, zoomFactor));
}

export default function TitleBar() {
  const router = useRouter();
  const [isAlwaysOnTop, setIsAlwaysOnTop] = useState(true);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isElectron, setIsElectron] = useState(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [uiZoom, setUiZoom] = useState(1);
  const { backdropOpacity, adjustBackdropOpacity } = useAppBackdrop();
  const { data: session } = authClient.useSession();
  const { activeTab, setActiveTab, compactMode, setCompactMode } = useTab();
  const { saveContext } = useInterviewContext();

  const applyUiZoom = useCallback((zoomFactor: number) => {
    const nextZoom = clampUiZoom(Number(zoomFactor.toFixed(1)));
    setUiZoom(nextZoom);
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(nextZoom));
    void window.electronAPI?.windowSetZoom(nextZoom).catch((error) => {
      console.error("Failed to change interface scale", error);
    });
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined" && window.electronAPI) {
      setIsElectron(true);
      window.electronAPI.windowIsAlwaysOnTop().then(setIsAlwaysOnTop);
      window.electronAPI.windowIsMaximized().then(setIsMaximized);

      if (window.electronAPI.updaterGetVersion) {
        void window.electronAPI.updaterGetVersion().then(setAppVersion);
      }
      if (window.electronAPI.onUpdaterStatus) {
        const unsubscribe = window.electronAPI.onUpdaterStatus((status) => {
          switch (status.type) {
            case "checking":
              setUpdateStatus("Проверка обновлений…");
              break;
            case "available":
              setUpdateStatus(`Доступна версия ${status.version}`);
              break;
            case "downloading":
              setUpdateStatus(
                `Загрузка обновления (${Math.round(status.percent)}%)`,
              );
              break;
            case "downloaded":
              setUpdateStatus(
                `Версия ${status.version} готова — перезапустите приложение`,
              );
              break;
            case "not-available":
              setUpdateStatus(`Обновлено (${status.version})`);
              break;
            case "error":
              setUpdateStatus("Ошибка проверки обновлений");
              break;
            default:
              setUpdateStatus(null);
          }
        });
        return unsubscribe;
      }
    }
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    const savedZoom = Number.parseFloat(
      localStorage.getItem(UI_ZOOM_STORAGE_KEY) ?? "",
    );
    if (Number.isFinite(savedZoom)) {
      applyUiZoom(savedZoom);
    } else {
      void api.windowGetZoom().then(setUiZoom).catch(console.error);
    }
  }, [applyUiZoom]);

  useEffect(() => {
    if (!isElectron) return;

    const handleZoomShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

      if (["+", "=", "Add"].includes(event.key)) {
        event.preventDefault();
        applyUiZoom(uiZoom + UI_ZOOM_STEP);
      } else if (["-", "_", "Subtract"].includes(event.key)) {
        event.preventDefault();
        applyUiZoom(uiZoom - UI_ZOOM_STEP);
      } else if (event.key === "0") {
        event.preventDefault();
        applyUiZoom(1);
      }
    };

    window.addEventListener("keydown", handleZoomShortcut);
    return () => window.removeEventListener("keydown", handleZoomShortcut);
  }, [applyUiZoom, isElectron, uiZoom]);

  const handleMinimize = async () => {
    if (window.electronAPI) {
      await window.electronAPI.windowMinimize();
    }
  };

  const handleMaximize = async () => {
    if (window.electronAPI) {
      const maximized = await window.electronAPI.windowMaximize();
      setIsMaximized(maximized);
    }
  };

  const handleClose = async () => {
    if (window.electronAPI) {
      await window.electronAPI.windowClose();
    }
  };

  const handleToggleAlwaysOnTop = async () => {
    if (window.electronAPI) {
      const newState = !isAlwaysOnTop;
      await window.electronAPI.windowAlwaysOnTop(newState);
      setIsAlwaysOnTop(newState);
    }
  };

  const handleBackdropChange = (delta: number) => {
    if (window.electronAPI) {
      adjustBackdropOpacity(delta);
    }
  };

  const handleCheckForUpdates = async () => {
    if (!window.electronAPI?.updaterCheck) return;
    setUpdateStatus("Проверка обновлений…");
    await window.electronAPI.updaterCheck();
  };

  const handleLogout = async () => {
    try {
      await authClient.signOut({
        fetchOptions: {
          onSuccess: () => {
            sendGTMEvent({ event: "logout" });
            window.dispatchEvent(new Event("auth:logout"));
          },
        },
      });
      window.dispatchEvent(new Event("auth:logout"));
    } catch (error) {
      console.error("Sign out failed", error);
      window.dispatchEvent(new Event("auth:logout"));
    }
  };

  const toggleCompactMode = () => {
    void saveContext().finally(() => setCompactMode(!compactMode));
  };

  if (!isElectron) {
    return null;
  }

  const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

  return (
    <div
      data-clickable
      data-window-chrome
      className="titlebar-chrome fixed left-0 right-0 top-0 z-50 flex h-8 select-none flex-col"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      {!compactMode && <SignalStrip activeTab={activeTab} />}
      <div className="flex min-h-0 flex-1 items-center justify-between px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden>
            <span className="absolute inline-flex h-full w-full rounded-full bg-accent/40" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-accent" />
          </span>
          <span className="truncate text-[11px] font-semibold text-text-primary">
            {constants.displayName}
          </span>

          {!compactMode && (
            <WorkspaceTabs
              activeTab={activeTab}
              onTabChange={setActiveTab}
              variant="titlebar"
              style={noDragStyle}
              className="ml-1 hidden md:flex"
            />
          )}
        </div>

        <div className="flex items-center gap-1" style={noDragStyle}>
          {session?.user?.email === "openeeer@gmail.com" && !compactMode && (
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 text-accent-text"
              onClick={() => router.push("/admin")}
              title="Администрирование"
              aria-label="Открыть администрирование"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
            </Button>
          )}
          {session?.user && (
            <UserMenu
              user={session.user}
              onLogout={() => void handleLogout()}
              variant="titlebar"
              className="mr-1 hidden sm:flex"
            />
          )}

          <div
            className="mr-1 flex items-center gap-0.5 rounded-md border border-border-subtle px-1.5 py-0.5"
            style={{
              backgroundColor: `color-mix(in oklch, var(--surface-raised) ${Math.round(backdropOpacity * 100)}%, transparent)`,
            }}
          >
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={() => handleBackdropChange(-0.1)}
              title="Прозрачнее"
            >
              <Minus className="h-3 w-3" />
            </Button>
            <span className="min-w-[28px] text-center text-[10px] font-medium text-text-secondary">
              {Math.round(backdropOpacity * 100)}%
            </span>
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={() => handleBackdropChange(0.1)}
              title="Темнее"
            >
              <Plus className="h-3 w-3" />
            </Button>
          </div>

          <div className="mr-1 flex items-center gap-0.5 rounded-md border border-border-subtle bg-surface-raised/80 px-1.5 py-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={() => applyUiZoom(uiZoom - UI_ZOOM_STEP)}
              disabled={uiZoom <= MIN_UI_ZOOM}
              title="Уменьшить интерфейс (Ctrl+-)"
              aria-label="Уменьшить интерфейс"
            >
              <ZoomOut className="h-3 w-3" />
            </Button>
            <button
              type="button"
              className="min-w-[32px] text-center text-[10px] font-medium text-text-secondary hover:text-text-primary"
              onClick={() => applyUiZoom(1)}
              title="Сбросить масштаб (Ctrl+0)"
              aria-label={`Масштаб ${Math.round(uiZoom * 100)}%. Сбросить до 100%`}
            >
              {Math.round(uiZoom * 100)}%
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={() => applyUiZoom(uiZoom + UI_ZOOM_STEP)}
              disabled={uiZoom >= MAX_UI_ZOOM}
              title="Увеличить интерфейс (Ctrl++)"
              aria-label="Увеличить интерфейс"
            >
              <ZoomIn className="h-3 w-3" />
            </Button>
          </div>

          <Button
            size="sm"
            variant="ghost"
            className={cn(
              "h-6 gap-1 px-1.5",
              compactMode && "text-accent-text",
            )}
            onClick={toggleCompactMode}
            title={
              compactMode
                ? "Полный режим"
                : "Компактный режим"
            }
          >
            {compactMode ? (
              <>
                <Maximize2 className="h-3 w-3" />
                <span className="text-[10px] font-medium">Полный</span>
              </>
            ) : (
              <Rows3 className="h-3 w-3" />
            )}
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6"
            onClick={() => void handleCheckForUpdates()}
            title={
              updateStatus ??
              (appVersion
                ? `Проверить обновления (v${appVersion})`
                : "Проверить обновления")
            }
          >
            <Download className="h-3 w-3" />
          </Button>

          <Button
            size="icon"
            variant="ghost"
            className={cn("h-6 w-6", isAlwaysOnTop && "text-info")}
            onClick={handleToggleAlwaysOnTop}
            title={
              isAlwaysOnTop ? "Не поверх окон" : "Поверх окон"
            }
          >
            {isAlwaysOnTop ? (
              <Pin className="h-3 w-3" />
            ) : (
              <PinOff className="h-3 w-3" />
            )}
          </Button>

          <div className="ml-1 flex items-center gap-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={handleMinimize}
              title="Свернуть"
            >
              <Minimize2 className="h-3 w-3" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5"
              onClick={handleMaximize}
              title={isMaximized ? "Восстановить" : "Развернуть"}
            >
              <Maximize2 className="h-3 w-3" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-5 w-5 hover:bg-destructive hover:text-accent-foreground"
              onClick={handleClose}
              title="Скрыть в трей"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
