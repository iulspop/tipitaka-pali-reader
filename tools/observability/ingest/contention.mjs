// Only retry a lost conditional write. A storage error has an ambiguous result
// and must propagate. Spread competing Workers over at most 635 ms of backoff.
export const writeAttempts = 8;
export async function afterConflict(attempt) {
  const delay = Math.floor(Math.random() * (5 * 2 ** attempt + 1));
  await new Promise((resolve) => setTimeout(resolve, delay));
}
