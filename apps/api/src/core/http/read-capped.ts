// From ECMS Pro apps/api/src/modules/lms/lms-client.ts (commit 22554e87), exported for both upstream clients.
export class SizeError extends Error {}

/** The body as text, aborting once it exceeds `max` bytes (ECMS lms-client.ts readCapped). */
export async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new SizeError();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new SizeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
