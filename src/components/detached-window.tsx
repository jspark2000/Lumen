"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const SurfaceContext = createContext<{ document?: Document; detached: boolean }>({ detached: false });
export const useWindowSurface = () => useContext(SurfaceContext);

export function useDetachedWindows(enabled: boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const bridge = window.lumenDesktop;
    if (bridge?.platform !== "darwin" || !bridge.setDetachedWindows) return;
    void bridge.setDetachedWindows(enabled).then(value => {
      if (active) setReady(value && enabled);
    }).catch(() => { if (active) setReady(false); });
    return () => { active = false; };
  }, [enabled]);
  return enabled && ready;
}

// Moving a stable portal host preserves React state, unsent text, and streams.
export default function DetachedWindow({
  enabled, kind, title, children, onClose, onDetached, onFailure,
}: {
  enabled: boolean;
  kind: "assistant" | "explanation";
  title: string;
  children: ReactNode;
  onClose: () => void;
  onDetached?: (detached: boolean) => void;
  onFailure: () => void;
}) {
  const inline = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [surface, setSurface] = useState<{ document?: Document; detached: boolean }>({ detached: false });
  const callbacks = useRef({ onClose, onDetached, onFailure });
  useLayoutEffect(() => { callbacks.current = { onClose, onDetached, onFailure }; });
  useLayoutEffect(() => {
    const node = document.createElement("div");
    node.style.display = "contents";
    // Acquire the external portal container before paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHost(node);
    return () => node.remove();
  }, []);
  useLayoutEffect(() => {
    if (!host || !inline.current) return;
    const home = inline.current;
    home.append(host);
    const attached = { document, detached: false };
    if (!enabled) {
      // Publish the DOM document after adopting the live host.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSurface(attached);
      callbacks.current.onDetached?.(false);
      return;
    }
    const child = window.open("about:blank", `lumen-${kind}`, "popup");
    if (!child) {
      // Publish the DOM document after adopting the live host.
       
      setSurface(attached);
      callbacks.current.onDetached?.(false);
      callbacks.current.onFailure();
      return;
    }
    const doc = child.document;
    const base = doc.createElement("base");
    base.href = window.location.href;
    doc.head.append(base);
    const syncAppearance = () => {
      for (const name of ["class", "style", "data-theme"])
        doc.documentElement.setAttribute(name, document.documentElement.getAttribute(name) || "");
      doc.body.className = document.body.className;
      doc.body.style.cssText = document.body.style.cssText;
      doc.documentElement.dataset.detachedPanel = kind;
    };
    const syncStyles = () => {
      doc.head.querySelectorAll("[data-lumen-style]").forEach(node => node.remove());
      for (const node of document.head.querySelectorAll("link[rel=stylesheet],style")) {
        const copy = node.cloneNode(true) as HTMLElement;
        copy.dataset.lumenStyle = "";
        doc.head.append(copy);
      }
    };
    syncAppearance();
    syncStyles();
    const style = doc.createElement("style");
    style.textContent = `
      html,body { margin:0; width:100%; height:100%; overflow:hidden; }
      .assistant-panel { position:relative!important; inset:auto!important; width:100%!important; height:100%; border:0; box-shadow:none!important; }
      .assistant-width-handle { display:none!important; }
      .detached-dialog { position:fixed!important; inset:0!important; width:100%!important; height:100%!important; max-width:none!important; max-height:none!important; transform:none!important; translate:none!important; border:0!important; border-radius:0!important; box-shadow:none!important; }
    `;
    doc.head.append(style);
    const theme = new MutationObserver(syncAppearance);
    theme.observe(document.documentElement, { attributes: true });
    theme.observe(document.body, { attributes: true });
    const styles = new MutationObserver(syncStyles);
    styles.observe(document.head, { childList: true, subtree: true, characterData: true });
    doc.body.append(host);
    let closing = false;
    const closed = () => {
      if (!closing) { closing = true; callbacks.current.onClose(); }
    };
    child.addEventListener("pagehide", closed);
    // Electron can close a blank window without dispatching pagehide.
    const poll = window.setInterval(() => { if (child.closed) closed(); }, 500);
     
    setSurface({ document: doc, detached: true });
    callbacks.current.onDetached?.(true);
    child.focus();
    return () => {
      closing = true;
      clearInterval(poll);
      child.removeEventListener("pagehide", closed);
      theme.disconnect();
      styles.disconnect();
      home.append(host);
      if (!child.closed) child.close();
      callbacks.current.onDetached?.(false);
    };
  }, [host, enabled, kind]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- This is an external DOM document, not React-owned data.
    if (surface.detached && surface.document) surface.document.title = title;
  }, [surface, title]);
  return <div ref={inline} style={{ display: "contents" }}>
    {host && createPortal(<SurfaceContext.Provider value={surface}>{children}</SurfaceContext.Provider>, host)}
  </div>;
}
