import { checkCreatorWrite, CreatorError, creatorRoute } from "@/lib/creator";
import { getExistingOwnerToken } from "@/lib/session-owner";
import { redeemOwnerRecovery } from "@/lib/owner-recovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_RECOVERY_BYTES = 1024;

function tooLargeError(): CreatorError {
  return new CreatorError("Recovery request is too large", 413);
}

async function readBoundedText(req: Request, maxBytes: number): Promise<string> {
  if (Number(req.headers.get("content-length")) > maxBytes) {
    throw tooLargeError();
  }
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw tooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseRecoveryCode(text: string): unknown {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new CreatorError("Invalid recovery request", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new CreatorError("Invalid recovery request", 400);
  }
  if (Object.keys(body).some((key) => key !== "code")) {
    throw new CreatorError("Invalid recovery request", 400);
  }
  return (body as { code?: unknown }).code;
}

export async function POST(req: Request) {
  return creatorRoute(async () => {
    checkCreatorWrite(req);
    const text = await readBoundedText(req, MAX_RECOVERY_BYTES);
    const code = parseRecoveryCode(text);
    return redeemOwnerRecovery(code, await getExistingOwnerToken());
  });
}
