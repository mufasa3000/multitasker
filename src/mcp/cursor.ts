/** List cursors are opaque to Claude; they encode the offset of the next page. */
const CURSOR = /^o(\d+)$/;

export const encodeCursor = (offset: number): string => `o${String(offset)}`;

/** The offset a cursor points at: 0 without one, `null` when it is not one of ours. */
export function decodeCursor(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0;
  const offset = CURSOR.exec(cursor)?.[1];
  return offset === undefined ? null : Number(offset);
}
