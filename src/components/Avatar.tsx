import React, { useMemo, useState } from "react";

interface Props {
  name?: string | null;
  email?: string | null;
  username?: string | null;
  size?: number;
  className?: string;
}

const AVATAR_COLORS = [
  "#2563eb",
  "#05a864",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
  "#4f46e5",
  "#0d9488",
];

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function resolveAvatarUrl(username?: string | null, email?: string | null, name?: string | null): string | null {
  if (username && /^[a-zA-Z0-9-]+$/.test(username.trim())) {
    return `https://github.com/${username.trim()}.png?size=64`;
  }
  const em = (email ?? "").trim();
  if (em) {
    // Match GitHub noreply: 123456+username@users.noreply.github.com or username@users.noreply.github.com
    const idMatch = em.match(/^(\d+)\+([^@]+)@users\.noreply\.github\.com$/i);
    if (idMatch) return `https://avatars.githubusercontent.com/u/${idMatch[1]}?s=64`;
    const userMatch = em.match(/^([^@]+)@users\.noreply\.github\.com$/i);
    if (userMatch) return `https://github.com/${userMatch[1]}.png?size=64`;
  }
  // Only treat author display name as a GitHub handle if it looks like a real handle
  // (contains a hyphen or digit, no spaces, e.g. `anunai-tech`, `Jayasri-SHNOOR`).
  // Never blindly guess `github.com/Aakarsh.png` for plain first names!
  const nm = (name ?? "").trim();
  if (nm && /^[a-zA-Z0-9-]+$/.test(nm) && /[-0-9]/.test(nm)) {
    return `https://github.com/${nm}.png?size=64`;
  }
  return null;
}

function getInitials(label: string): string {
  const clean = label.trim();
  if (!clean) return "?";
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export const Avatar: React.FC<Props> = ({
  name,
  email,
  username,
  size = 18,
  className = "",
}) => {
  const [failed, setFailed] = useState(false);
  const label = username || name || email || "?";
  const url = useMemo(() => resolveAvatarUrl(username, email, name), [username, email, name]);
  const bg = useMemo(() => AVATAR_COLORS[hashString(label) % AVATAR_COLORS.length], [label]);
  const initials = useMemo(() => getInitials(label), [label]);

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={label}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-full border border-zinc-700/70 bg-zinc-800 object-cover ${className}`}
      />
    );
  }

  return (
    <span
      aria-label={label}
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        fontSize: Math.max(8, Math.round(size * 0.44)),
      }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-white/10 font-semibold leading-none text-white select-none ${className}`}
    >
      {initials}
    </span>
  );
};
