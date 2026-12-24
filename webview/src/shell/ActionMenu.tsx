import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../chat/clipboard";

export type Action = {
  label: string;
  run: () => void;
  title?: string;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
};
type Choice = Action | false | null | undefined;
type Menu = {
  key: string;
  label: string;
  items: Action[];
  anchor: HTMLElement;
  x: number;
  y: number;
  button: boolean;
  keyboard: boolean;
};

export function copyAction(label: string, text: string): Action {
  return {
    label,
    run: () => {
      void copyText(text).then((ok) => {
        if (!ok) window.prompt("Copy this text", text);
      });
    },
  };
}

export function sessionLink(id: string) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("ws", id);
  return url.href;
}

// The same commands can open under an overflow button or at the pointer.
// Portal outside scroll panes and stacking contexts so no row can clip its menu.
export function useActionMenu() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => setMenu(null);
  const open = (e: MouseEvent<HTMLElement>, label: string, choices: Choice[], key = label) => {
    if (e.defaultPrevented) return;
    const button = e.type === "click";
    e.preventDefault();
    e.stopPropagation();
    const anchor = button
      ? e.currentTarget
      : e.target instanceof HTMLElement
        ? e.target
        : e.currentTarget;
    if (button && menu?.button && menu.anchor === anchor) return close();
    const items = choices.filter((item): item is Action => !!item);
    setMenu({
      key,
      label,
      anchor,
      items,
      x: e.clientX,
      y: e.clientY,
      button,
      keyboard: button ? e.detail === 0 : !e.clientX && !e.clientY,
    });
  };

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!menu || !panel) return;
    const rect = menu.anchor.getBoundingClientRect();
    const gap = 6;
    const x = menu.button ? rect.right - panel.offsetWidth : menu.keyboard ? rect.left : menu.x;
    const y = menu.button || menu.keyboard ? rect.bottom + 2 : menu.y;
    const bottom = window.innerHeight - panel.offsetHeight - gap;
    const above = (menu.button || menu.keyboard ? rect.top : y) - panel.offsetHeight - 2;
    panel.style.left =
      Math.max(gap, Math.min(x, window.innerWidth - panel.offsetWidth - gap)) + "px";
    panel.style.top = Math.max(gap, y <= bottom ? y : above >= gap ? above : bottom) + "px";
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:enabled"));
    if (menu.keyboard) buttons[0]?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (panel.contains(e.target as Node)) return;
      // A streaming chat can scroll independently of an open sidebar or file menu.
      if (e.type === "scroll" && e.target instanceof Element && !e.target.contains(menu.anchor))
        return;
      if (e.type === "pointerdown" && menu.button && menu.anchor.contains(e.target as Node)) return;
      close();
    };
    const keydown = (e: KeyboardEvent) => {
      if (e.key === "Tab") return close();
      if (!["Escape", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        if (panel.contains(document.activeElement)) menu.anchor.focus({ preventScroll: true });
        close();
        return;
      }
      const i = buttons.findIndex((b) => b === document.activeElement);
      const last = buttons.length - 1;
      let next = i + 1;
      if (e.key === "Home" || next > last) next = 0;
      if (e.key === "ArrowUp") next = i <= 0 ? last : i - 1;
      if (e.key === "End") next = last;
      buttons[next]?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", keydown, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", keydown, true);
    };
  }, [menu]);

  const popup =
    menu &&
    createPortal(
      <div
        className="sidebar-popover-menu action-menu"
        role="menu"
        aria-label={menu.label}
        ref={ref}
        onMouseDown={(e) => e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {menu.items.map((item) => (
          <div key={item.label} role="none">
            {item.divider && <div className="sidebar-menu-sep" role="separator" />}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={item.title}
              className={item.danger ? "sidebar-menu-danger" : undefined}
              onClick={() => {
                close();
                item.run();
              }}
            >
              {item.label}
            </button>
          </div>
        ))}
      </div>,
      document.body,
    );
  return { open, popup, key: menu?.key, close };
}
