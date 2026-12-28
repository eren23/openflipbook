import { cityFile } from "@/lib/city-build";
import { fileAnswer } from "@/lib/city-file-answer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  return fileAnswer(() => cityFile(id, file));
}
