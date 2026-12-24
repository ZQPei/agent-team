import { modelCode, withoutRole } from "../../../shared/agent";
import type { AgentInfo } from "../state/useServer";

export function UserAvatar({ size }: { size?: number }) {
  return (
    <span
      className="avatar-user avatar-user-img"
      style={size ? { width: size, height: size } : undefined}
    >
      <img src="avatars/user.webp" alt="You" />
    </span>
  );
}

const modelColors = new Map([
  ["neon", "#078272"],
  ["astra", "#7956cf"],
  ["carbon", "#b55820"],
  ["helium", "#2971ba"],
  ["hydrogen", "#ba4272"],
  ["argon", "#5563bf"],
]);

// A forward can outlive its agent and only carry a name and an avatar.
function codeFromName(name: string) {
  return /^([a-z][a-z0-9]*)-\d{2,}$/i.exec(withoutRole(name))?.[1].toLowerCase();
}

function modelColor(code: string) {
  const fixed = modelColors.get(code);
  if (fixed) return fixed;

  // Keep new model colors stable across sessions and catalog changes.
  let hue = 0;
  for (const letter of code) hue = (hue * 31 + letter.charCodeAt(0)) % 360;
  const lightness = hue >= 35 && hue <= 190 ? 31 : 43;
  return `hsl(${hue}, 55%, ${lightness}%)`;
}

// Saved letters may still refer to the harness, or to a model used before /model.
// Only infer initials for generated names, including snapshots saved in quotes.
export function displayAvatar(name: string, avatar: string) {
  if (!/^[a-z]$/i.test(avatar)) return avatar;
  return codeFromName(name)?.[0].toUpperCase() || avatar;
}

export function isImageAvatar(avatar: string): boolean {
  return (
    avatar.includes("/") ||
    avatar.endsWith(".jpg") ||
    avatar.endsWith(".png") ||
    avatar.endsWith(".webp")
  );
}

export function Avatar({
  avatar,
  color,
  model,
  name,
  size = 28,
  title,
}: {
  avatar: string;
  color: string;
  model?: string;
  name: string;
  size?: number;
  title?: string;
}) {
  if (name === "User" && avatar === "👤") return <UserAvatar size={size} />;
  const isImg = isImageAvatar(avatar);
  const code = model ? modelCode(model) : codeFromName(name);
  return (
    <div
      className="agent-avatar"
      style={{
        width: size,
        height: size,
        background: isImg ? "transparent" : code ? modelColor(code) : color,
        fontSize: size * 0.5,
      }}
      title={title ?? name}
    >
      {isImg ? (
        <img
          src={avatar}
          alt={name}
          style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover" }}
        />
      ) : (
        displayAvatar(name, avatar)
      )}
    </div>
  );
}

export function AgentAvatar({ agent, size = 28 }: { agent: AgentInfo; size?: number }) {
  return (
    <Avatar
      avatar={agent.avatar}
      color={agent.color}
      model={agent.model}
      name={agent.name}
      size={size}
      title={`${agent.name} (${agent.model})`}
    />
  );
}
