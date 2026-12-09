/** Helpers for adding owners in bulk and tracking entry fees. */

export interface NewOwner { name: string; email: string | null }

/**
 * One owner per line: "Name", "Name, email" or "Name <email>". Also takes tabs (pasted from a spreadsheet).
 * Blank lines and repeats (case-insensitive) are dropped.
 */
export function parseOwnerList(text: string): NewOwner[] {
  const seen = new Set<string>();
  const out: NewOwner[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const email = line.match(/[^\s<>,;\t]+@[^\s<>,;\t]+\.[^\s<>,;\t]+/)?.[0] ?? null;
    const name = (email ? line.replace(email, '') : line).replace(/[<>]/g, '').split(/[,\t;]/)[0].replace(/\s+/g, ' ').trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, email });
  }
  return out;
}

/** A random 4-digit PIN (1000-9999), from the browser's secure random source. */
export function randomPin(rand: () => number = secureRandom): string {
  return String(1000 + Math.floor(rand() * 9000));
}

function secureRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

export function paidSummary(owners: { name: string; paid: boolean }[], fee: number) {
  const paid = owners.filter((o) => o.paid);
  return {
    paid: paid.length,
    total: owners.length,
    collected: paid.length * fee,
    pot: owners.length * fee,
    unpaid: owners.filter((o) => !o.paid).map((o) => o.name),
  };
}

/** The text to copy after a bulk add: one "Name: PIN" per line, plus the link. */
export function pinsText(rows: { name: string; pin: string }[], appUrl: string): string {
  return [...rows.map((r) => `${r.name}: ${r.pin}`), '', `Sign in at ${appUrl}`].join('\n');
}
