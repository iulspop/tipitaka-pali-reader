// Order-independent checks for accidental substitution. Each daily producer
// has at most 60,000 rows, so both unsigned 32-bit sums remain exact in JS.
const encoder = new TextEncoder();
export async function receiptSums(rows) {
  let sumA = 0,
    sumB = 0;
  for (let i = 0; i < rows.length; i += 64) {
    const part = rows
      .slice(i, i + 64)
      .map(async ({ event_id, received_at_ms }) => {
        if (
          typeof event_id !== "string" ||
          !event_id ||
          !Number.isSafeInteger(received_at_ms)
        )
          throw Error("Missing receipt identity");
        const bytes = encoder.encode(event_id + "/" + received_at_ms);
        const view = new DataView(await crypto.subtle.digest("SHA-256", bytes));
        sumA += view.getUint32(0);
        sumB += view.getUint32(4);
      });
    await Promise.all(part);
  }
  return { sumA, sumB };
}

// Keep identifiers inside Basin. Convert the first two big-endian words
// from hex with scalar functions available in Basin SQL.
export const receiptHashSQL =
  "encode(digest(concat(event_id, '/', CAST(received_at_ms AS VARCHAR)), 'sha256'), 'hex')";
export function receiptSumSQL(offset) {
  return (
    "SUM(" +
    Array.from(
      { length: 8 },
      (_, i) =>
        "(strpos('0123456789abcdef', substr(receipt_hash, " +
        (offset + i + 1) +
        ", 1)) - 1) * " +
        16 ** (7 - i),
    ).join(" + ") +
    ")"
  );
}
