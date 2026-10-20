"use client";

import { useSyncExternalStore, type ReactNode } from "react";

declare global {
  interface Window {
    lumenDesktop?: {
      platform: string;
      setDetachedWindows?: (enabled: boolean) => Promise<boolean>;
      onOpenSettings?: (listener: () => void) => () => void;
    };
  }
}

const subscribe = () => () => {};
const isMacDesktop = () => window.lumenDesktop?.platform === "darwin";
const serverSnapshot = () => false;

export function useMacDesktop() {
  return useSyncExternalStore(subscribe, isMacDesktop, serverSnapshot);
}

export default function DesktopChrome({ children }: { children: ReactNode }) {
  const desktop = useMacDesktop();
  return (
    <div className="flex h-full min-h-0 flex-col">
      {desktop && (
        <div
          className="desktop-titlebar flex h-7 shrink-0 select-none items-center justify-center bg-background text-[12px] text-subtle [-webkit-app-region:drag]"
          aria-hidden="true"
        >
          Lumen
        </div>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
