import { harnessNames, type Harness } from "../../../shared/agent";

export function HarnessBadge({ backend }: { backend: Harness }) {
  return (
    <span className={`message-badge harness-badge harness-${backend}`}>
      {harnessNames[backend]}
    </span>
  );
}
