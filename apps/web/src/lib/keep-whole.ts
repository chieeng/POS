/**
 * Pieces of a text that must never break over two lines (style list B: names and numbers
 * whole): an amount with its unit ("155 g", "1.5 kg", "12 pcs") and a receipt number
 * ("JR-20261221-2W5G-4", which would otherwise break at a hyphen).
 */
const WHOLE =
  /\b\d+(?:[.,]\d+)?\s(?:g|kg|mg|ml|mL|L|l|pcs|pc|pack|packs|box|boxes|m|cm)\b|\b[A-Z0-9]{1,6}-\d{8}-[A-Z0-9]{2,8}-\d+\b/g;

export interface Piece {
  text: string;
  whole: boolean;
}

/** Splits a text into plain pieces and pieces to keep on one line. */
export function splitWhole(text: string): Piece[] {
  const pieces: Piece[] = [];
  let last = 0;
  for (const match of text.matchAll(WHOLE)) {
    const start = match.index;
    if (start > last) pieces.push({ text: text.slice(last, start), whole: false });
    pieces.push({ text: match[0], whole: true });
    last = start + match[0].length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last), whole: false });
  return pieces;
}
