import type { ClientSession, Db } from "mongodb";
import { expect, it, vi } from "vitest";
import { reserveGenerationSpend } from "./generation-reservation";

function ledger() {
  const totals = new Map<string, number>();
  const collection = () => ({
    findOne: async ({ _id }: { _id: string }) => (totals.has(_id) ? { _id, total: totals.get(_id) } : null),
    updateOne: async ({ _id }: { _id: string }, { $inc }: { $inc: { total: number } }) =>
      void totals.set(_id, (totals.get(_id) ?? 0) + $inc.total),
  });
  return { totals, db: { collection } as unknown as Db };
}

it("counts a request in a total without a date and keeps the limit of the caller", async () => {
  vi.stubEnv("MOTION_DAILY_CAP_USD", "3");
  const { totals, db } = ledger();
  const reserve = (day: string, limit: number) =>
    reserveGenerationSpend(db, {} as ClientSession, "film", "motion", 1, "MOTION_DAILY_CAP_USD", new Date(day), "3", { id: "film:total", limit });
  expect(await reserve("2026-12-24", 2)).toEqual(["day:2026-12-24", "sess:film:2026-12-24", "motion:2026-12-24", "film:total"]);
  await reserve("2026-12-25", 2);
  expect(totals.get("film:total")).toBe(2);
  await expect(reserve("2026-12-26", 2)).rejects.toThrow("Generation spend cap reached");
  await expect(reserve("2026-12-26", 0)).rejects.toThrow("spend cap is invalid");
  vi.unstubAllEnvs();
});
