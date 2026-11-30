// Drone registry is modeled as: name (model) + symbol (registration/identifier).
// Keep `droneRegistryMap` for backward compatibility (legacy code expects an array of names).

// No built-in sample aircraft; options come from registration / API only.
export const droneRegistryGroups = [];

export const droneRegistryMap = droneRegistryGroups.map((g) => g.name);

export function normalizeDronePart(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

// Accepts: "Name（SYM）", "Name (SYM)", "Name - SYM", "Name|SYM"
export function parseDroneValue(value) {
  const raw = String(value || "").trim();
  if (!raw) return { name: "", symbol: "" };

  // Full-width Japanese parentheses
  const jp = raw.match(/^(.+?)\s*（\s*(.+?)\s*）\s*$/);
  if (jp) return { name: normalizeDronePart(jp[1]), symbol: normalizeDronePart(jp[2]) };

  // ASCII parentheses
  const en = raw.match(/^(.+?)\s*\(\s*(.+?)\s*\)\s*$/);
  if (en) return { name: normalizeDronePart(en[1]), symbol: normalizeDronePart(en[2]) };

  // Dash separator
  const dash = raw.match(/^(.+?)\s*[-–—]\s*(.+?)\s*$/);
  if (dash) return { name: normalizeDronePart(dash[1]), symbol: normalizeDronePart(dash[2]) };

  // Pipe separator
  const pipe = raw.match(/^(.+?)\s*[|｜]\s*(.+?)\s*$/);
  if (pipe) return { name: normalizeDronePart(pipe[1]), symbol: normalizeDronePart(pipe[2]) };

  return { name: normalizeDronePart(raw), symbol: "" };
}

export function formatDroneValue(name, symbol) {
  const n = normalizeDronePart(name);
  const s = normalizeDronePart(symbol);
  if (!n) return "";
  return s ? `${n}（${s}）` : n;
}

export function groupDroneValues(values) {
  const groups = new Map();
  (Array.isArray(values) ? values : []).forEach((v) => {
    const { name, symbol } = parseDroneValue(v);
    if (!name) return;
    if (!groups.has(name)) groups.set(name, new Set());
    if (symbol) groups.get(name).add(symbol);
    else groups.get(name).add("");
  });

  return [...groups.entries()]
    .map(([name, set]) => ({ name, symbols: [...set].filter((x) => x !== "") }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
}
