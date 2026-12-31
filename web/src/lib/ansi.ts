export interface AnsiSegment {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

const ANSI_COLORS: Record<number, string> = {
  30: "#6B7280",
  31: "#F87171",
  32: "#4ADE80",
  33: "#FBBF24",
  34: "#60A5FA",
  35: "#E879F9",
  36: "#22D3EE",
  37: "#E5E7EB",
  90: "#71717A",
  91: "#FCA5A5",
  92: "#86EFAC",
  93: "#FDE047",
  94: "#93C5FD",
  95: "#F0ABFC",
  96: "#67E8F9",
  97: "#FAFAFA",
};

const ANSI_RE = /\x1b\[([0-9;]*)m/g;

export function parseAnsi(input: string): AnsiSegment[] {
  const segments: AnsiSegment[] = [];
  let lastIndex = 0;
  let color: string | undefined;
  let bold = false;
  let dim = false;

  for (const match of input.matchAll(ANSI_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ text: input.slice(lastIndex, idx), color, bold, dim });
    }
    const codes = (match[1] || "0").split(";").map((n) => parseInt(n || "0", 10));
    for (const c of codes) {
      if (c === 0) {
        color = undefined;
        bold = false;
        dim = false;
      } else if (c === 1) {
        bold = true;
      } else if (c === 2) {
        dim = true;
      } else if (c === 22) {
        bold = false;
        dim = false;
      } else if (c === 39) {
        color = undefined;
      } else if (ANSI_COLORS[c]) {
        color = ANSI_COLORS[c];
      }
    }
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex), color, bold, dim });
  }
  return segments.length ? segments : [{ text: input }];
}

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, "");
}
