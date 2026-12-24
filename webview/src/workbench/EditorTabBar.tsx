import { useActionMenu } from "../shell/ActionMenu";
import { FileIcon } from "../panels/FileIcon";
import { Icon } from "../panels/Icon";
import { EXTERNAL_ROOT_ID, fileBasename, type DiffComparison, type EditorTab } from "./model";

export interface EditorTabBarProps {
  tabs: EditorTab[];
  activeTabId: string | null;
  onActivate: (tabId: string) => void;
  onPin: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCopyPath: (tab: EditorTab) => void;
  onReveal: (tab: EditorTab) => void;
}

const COMPARISON_TAG: Record<DiffComparison, string> = {
  staged: "Staged",
  unstaged: "Unstaged",
  untracked: "Untracked",
  branch: "Diff",
};

export function EditorTabBar({
  tabs,
  activeTabId,
  onActivate,
  onPin,
  onClose,
  onCloseOthers,
  onCopyPath,
  onReveal,
}: EditorTabBarProps) {
  const menu = useActionMenu();

  return (
    <div className="wb-tabbar" role="tablist" aria-label="Open documents">
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const name = fileBasename(tab.document.path);
        const diffTag = tab.kind === "diff" ? COMPARISON_TAG[tab.comparison ?? "branch"] : null;
        const tooltip = [
          tab.document.absPath ?? tab.document.path,
          tab.document.rootLabel ? `(${tab.document.rootLabel})` : null,
          tab.document.external ? "External · Read-only" : null,
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <div
            key={tab.id}
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            className={`wb-tab${active ? " active" : ""}${!tab.pinned ? " wb-tab-preview" : ""}`}
            title={tooltip}
            onClick={() => onActivate(tab.id)}
            onDoubleClick={() => onPin(tab.id)}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.id);
              }
            }}
            onContextMenu={(e) =>
              menu.open(e, "Tab actions", [
                { label: "Close", run: () => onClose(tab.id) },
                {
                  label: "Close Others",
                  disabled: tabs.length <= 1,
                  run: () => onCloseOthers(tab.id),
                },
                !tab.pinned && { label: "Pin", run: () => onPin(tab.id) },
                { label: "Copy Path", divider: true, run: () => onCopyPath(tab) },
                !tab.document.external &&
                  tab.document.rootId !== EXTERNAL_ROOT_ID && {
                    label: "Reveal in Explorer",
                    run: () => onReveal(tab),
                  },
              ])
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onActivate(tab.id);
              }
            }}
          >
            <FileIcon name={name} />
            <span className="wb-tab-label">{name}</span>
            {diffTag && <span className="wb-tab-tag">{diffTag}</span>}
            {tab.document.external && (
              <span className="wb-tab-ext" title="External · Read-only">
                Ext
              </span>
            )}
            <button
              type="button"
              className="wb-tab-close"
              aria-label={`Close ${name}`}
              title="Close (Alt+W)"
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.id);
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}

      {menu.popup}
    </div>
  );
}
