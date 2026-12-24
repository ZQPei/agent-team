import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export function useRowReorder(save: (scope: string, order: string[]) => void) {
  const cancel = useRef<(() => void) | null>(null);
  const dragged = useRef(false);
  useEffect(() => () => cancel.current?.(), []);

  return (scope: string, id: string, rows: string[]) => {
    if (rows.length < 2) return {};
    const move = (to: number) => {
      const index = rows.indexOf(id);
      if (to === index || to < 0 || to >= rows.length) return;
      const next = rows.slice();
      next.splice(index, 1);
      next.splice(to, 0, id);
      save(scope, next);
    };
    function start(e: ReactPointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      dragged.current = false;
      const target = e.target as Element;
      if (
        target.closest("input,button,a") ||
        (e.pointerType !== "mouse" && !target.closest(".row-grip"))
      )
        return;
      const source = e.currentTarget;
      const index = rows.indexOf(id);
      const pane = source.closest<HTMLElement>(".sidebar-pane-body");
      if (!pane) return;
      const siblings = Array.from(pane.querySelectorAll<HTMLElement>("[data-sort-scope]")).filter(
        (row) => row.dataset.sortScope === scope,
      );
      if (siblings.length !== rows.length || siblings[index] !== source) return;
      const pointer = e.pointerId;
      const startY = e.clientY;
      let y = startY,
        to = index,
        animation = 0;
      // A project moves together with its children. Draw the insertion line
      // around the entire group, but use the header as its drag target.
      const targets = siblings.map((row) => (scope === "projects" ? row.parentElement! : row));
      const update = () => {
        const bounds = pane.getBoundingClientRect();
        const speed = y < bounds.top + 24 ? -6 : y > bounds.bottom - 24 ? 6 : 0;
        const scrollTop = pane.scrollTop;
        if (speed) pane.scrollTop += speed;
        let next = index;
        for (const [i, row] of siblings.entries()) {
          const rect = row.getBoundingClientRect();
          if (i < index && y < rect.bottom - 4) {
            next = i;
            break;
          }
          if (i > index && y > rect.top + 4) next = i;
        }
        if (next !== to) {
          delete targets[to].dataset.drop;
          to = next;
          if (to !== index) targets[to].dataset.drop = to < index ? "before" : "after";
        }
        return pane.scrollTop !== scrollTop;
      };
      const tick = () => {
        if (!siblings.every((row) => row.isConnected)) return stop();
        animation = update() ? requestAnimationFrame(tick) : 0;
      };
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointer) return;
        y = ev.clientY;
        if (!dragged.current) {
          if (Math.abs(y - startY) < 5) return;
          if (!source.isConnected) return stop();
          dragged.current = true;
          source.setPointerCapture?.(pointer);
          source.classList.add("row-dragging");
        }
        if (!animation) animation = requestAnimationFrame(tick);
      };
      const stop = () => {
        cancelAnimationFrame(animation);
        source.classList.remove("row-dragging");
        delete targets[to].dataset.drop;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("blur", stop);
        window.removeEventListener("keydown", onKey);
        cancel.current = null;
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointer) return;
        if (dragged.current) {
          y = ev.clientY;
          update();
        }
        stop();
        if (dragged.current) move(to);
      };
      const onKey = (ev: globalThis.KeyboardEvent) => {
        if (ev.key === "Escape") stop();
      };
      cancel.current = stop;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("blur", stop);
      window.addEventListener("keydown", onKey);
    }
    return {
      "data-sort-scope": scope,
      onPointerDown: start,
      onClickCapture: (e: React.MouseEvent) => {
        if (dragged.current && e.detail) {
          e.preventDefault();
          e.stopPropagation();
        }
        dragged.current = false;
      },
      onKeyDown: (e: KeyboardEvent) => {
        if (
          !e.altKey ||
          !["ArrowUp", "ArrowDown"].includes(e.key) ||
          (e.target as Element).closest("input")
        )
          return;
        e.preventDefault();
        move(rows.indexOf(id) + (e.key === "ArrowUp" ? -1 : 1));
      },
    };
  };
}
