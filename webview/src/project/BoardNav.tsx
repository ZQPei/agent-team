import {
  cursorPermissions,
  isCursorPermission,
  type CursorPermission,
} from "../../../shared/cursor-permission";
import type { Objective, ObjectiveStatus } from "../state/useServer";
import { areaCounts, type BoardFilter } from "./board";
import { STATUSES, STATUS_LABEL } from "./boardShared";
import { FilterChip } from "./parts";

const cursorModes = {
  restricted: ["Restricted", "Use the existing Cursor CLI permissions without adding commands."],
  development: [
    "Development",
    "Allow project tools, common read commands, Git inspection and npm checks, tests and builds. Scripts run project code.",
  ],
  trusted: ["Full trust", "Allow arbitrary commands unless explicitly denied by Cursor."],
};

export function BoardNav({
  objectives,
  filter,
  counts,
  inView,
  archivedCount,
  projectArchived,
  autoLead,
  cursorPermission,
  onCursorPermission,
  onAutoLead,
  onNewObjective,
  onSelectArea,
  onToggleStatus,
  onToggleArchiveFilter,
  onArchive,
  onDelete,
}: {
  objectives: Objective[];
  filter: BoardFilter;
  counts: Record<ObjectiveStatus, number>;
  inView: number;
  archivedCount: number;
  projectArchived: boolean;
  autoLead: boolean;
  cursorPermission: CursorPermission;
  onCursorPermission?: (mode: CursorPermission) => void;
  onAutoLead?: (enabled: boolean) => void;
  onNewObjective?: () => void;
  onSelectArea: (area: string | null) => void;
  onToggleStatus: (status: ObjectiveStatus) => void;
  onToggleArchiveFilter: () => void;
  onArchive?: (archived: boolean) => void;
  onDelete: () => void;
}) {
  return (
    <nav className="bp-nav" aria-label="Filters">
      <div className="bp-areas">
        {!projectArchived && (onAutoLead || autoLead) && (
          <button
            type="button"
            className="bp-auto-lead"
            role="switch"
            aria-checked={autoLead}
            disabled={!onAutoLead}
            title={
              autoLead
                ? "Stop new assignments. Existing workers continue."
                : "Let the lead plan, assign and verify active objectives"
            }
            onClick={() => onAutoLead?.(!autoLead)}
          >
            Auto Lead <span aria-hidden="true" />
          </button>
        )}
        {!projectArchived && (
          <label
            className="bp-cursor-mode"
            title={cursorModes[cursorPermission][1] + " Applies on the next turn."}
          >
            <span>
              Cursor<span className="bp-permission-label"> permissions</span>
            </span>
            <select
              aria-label="Cursor permissions"
              value={cursorPermission}
              disabled={!onCursorPermission}
              onChange={(e) => {
                const mode = e.currentTarget.value;
                if (isCursorPermission(mode)) onCursorPermission?.(mode);
              }}
            >
              {cursorPermissions.map((mode) => (
                <option key={mode} value={mode}>
                  {cursorModes[mode][0]}
                </option>
              ))}
            </select>
          </label>
        )}
        {onNewObjective && (
          <button
            className="bp-new-objective"
            title="Open a template in the lead’s chat. Add your goal before sending."
            onClick={onNewObjective}
          >
            + New Objective
          </button>
        )}
        <button
          className={`bp-area${filter.area === null ? " active" : ""}`}
          onClick={() => onSelectArea(null)}
        >
          <span className="bp-area-name">All areas</span>
          <span className="bp-count">{inView}</span>
        </button>
        {areaCounts(objectives, filter).map((a) => (
          <button
            key={a.area}
            className={`bp-area${filter.area === a.area ? " active" : ""}${a.count ? "" : " empty"}`}
            onClick={() => onSelectArea(a.area)}
          >
            <span className="bp-area-name">{a.area}</span>
            <span className="bp-count">{a.count}</span>
          </button>
        ))}
      </div>
      <div className="bp-filters">
        <div className="bp-statuses" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <FilterChip
              key={s}
              label={STATUS_LABEL[s]}
              count={counts[s]}
              pressed={!filter.archive && filter.statuses.includes(s)}
              disabled={filter.archive}
              onClick={() => onToggleStatus(s)}
            />
          ))}
          {archivedCount > 0 && (
            <FilterChip
              className="bp-archive-toggle"
              label="Archive"
              count={archivedCount}
              pressed={filter.archive}
              onClick={onToggleArchiveFilter}
            />
          )}
        </div>
      </div>
      {onArchive && (
        <button className="bp-archive" onClick={() => onArchive(!projectArchived)}>
          {projectArchived ? "Restore project" : "Archive project"}
        </button>
      )}
      <button className="bp-delete" onClick={onDelete}>
        Delete project
      </button>
    </nav>
  );
}
