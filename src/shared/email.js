export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function splitEmailTokens(value) {
  return String(value ?? "")
    .split(/[,\n;，；\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function normalizeEmailList(input) {
  const values = Array.isArray(input)
    ? input.flatMap((value) => splitEmailTokens(value))
    : typeof input === "string"
      ? splitEmailTokens(input)
      : input == null
        ? []
        : splitEmailTokens(input);

  const seen = new Set();
  const normalized = [];
  for (const value of values) {
    const email = normalizeEmail(value);
    if (!email || seen.has(email)) {
      continue;
    }

    seen.add(email);
    normalized.push(email);
  }

  return normalized;
}
