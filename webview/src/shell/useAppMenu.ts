import type { MouseEvent, RefObject } from "react";
import { pasteFromClipboard, selectionText } from "../chat/clipboard";
import type { ComposerState } from "../composer/useComposer";
import type { MessagePicks } from "../composer/useMessagePicks";
import type { Workspace } from "../state/useServer";
import type { Overlays } from "./AppOverlays";
import { copyAction, sessionLink, useActionMenu, type Action } from "./ActionMenu";
import { isDemoWorkspace } from "../dev/demoWorkspace";

export function useAppMenu(
  session: Workspace | undefined,
  overlays: Overlays,
  composer: ComposerState,
  textarea: RefObject<HTMLTextAreaElement | null>,
  picks: MessagePicks,
) {
  const menu = useActionMenu();
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented) return;
    const target = e.target as Element;
    const field = target.closest("input,textarea");
    if (
      (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
      field.selectionStart != null
    ) {
      const start = field.selectionStart,
        end = field.selectionEnd ?? start;
      const selected = field.value.slice(start, end);
      const editable = !field.readOnly && !field.disabled;
      const hidden = field.type === "password";
      const restore = () => {
        field.focus({ preventScroll: true });
        field.setSelectionRange(start, end);
      };
      menu.open(e, "Text actions", [
        !hidden && {
          label: "Cut",
          disabled: !editable || !selected,
          run: () => {
            restore();
            if (!document.execCommand?.("cut"))
              overlays.setNotice("Use ⌘X or Ctrl+X to cut the selection.");
          },
        },
        !hidden && { ...copyAction("Copy", selected), disabled: !selected },
        {
          label: "Paste",
          disabled: !editable,
          run: () => {
            restore();
            const value = field.value;
            void pasteFromClipboard(
              field,
              field === textarea.current ? composer.addImages : undefined,
              () =>
                document.activeElement === field &&
                field.value === value &&
                field.selectionStart === start &&
                field.selectionEnd === end,
              () => overlays.setNotice("Clipboard access unavailable. Use ⌘V or Ctrl+V to paste."),
            );
          },
        },
        {
          label: "Select all",
          divider: true,
          run: () => {
            field.focus();
            field.select();
          },
        },
      ]);
      return;
    }
    const items: Action[] = [];
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString()) {
      items.push(copyAction("Copy selection", selectionText() || selection.toString()));
    }
    const link = target.closest("a[href]");
    if (link instanceof HTMLAnchorElement && /^https?:$/.test(link.protocol)) {
      items.push(copyAction("Copy link address", link.href), {
        label: "Open link in new tab",
        run: () => window.open(link.href, "_blank", "noopener,noreferrer"),
      });
    }
    const code = target.closest<HTMLElement>("[data-code-source]")?.dataset.codeSource;
    if (code) items.push(copyAction("Copy code", code));
    const id = target.closest(".message[id]")?.id.slice(4);
    const message = id ? session?.messages.find((m) => m.id === id) : undefined;
    if (message?.content) {
      items.push(copyAction("Copy message", message.content));
      if (!picks.pickMode && message.status !== "streaming") {
        items.push({
          label: "Quote message",
          run: () => {
            composer.handleQuote(message);
            textarea.current?.focus();
          },
        });
      }
    }
    if (!items.length) {
      if (session && !isDemoWorkspace(session.id)) {
        const projectId = session.projectLink?.projectId;
        if (projectId)
          items.push({ label: "Open board", run: () => overlays.setBoardProjectId(projectId) });
        if (!session.archivedAt)
          items.push({ label: "Add agent", run: () => overlays.setAddAgentFor(session.id) });
        items.push(
          copyAction("Copy session link", sessionLink(session.id)),
          copyAction("Copy working directory", session.cwd),
        );
      }
      items.push({ label: "New project or session", run: overlays.onCreateWorkspace });
    }
    menu.open(e, message ? "Message actions" : "Workspace actions", items);
  };
  return { onContextMenu, popup: menu.popup };
}
