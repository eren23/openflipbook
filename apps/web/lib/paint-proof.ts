import { createHmac } from "node:crypto";

export function signPlate(sessionId: string, plate: unknown) {
  const key = process.env.LOCAL_PAINTER_TOKEN;
  if (!key) throw new Error("Local painting is disabled.");
  return createHmac("sha256", key).update(JSON.stringify([sessionId, plate])).digest("hex");
}
