import type { SupabaseClient } from "@supabase/supabase-js";

import type { BranchBook } from "../../application/use-cases/summarize-branches";
import type { AgencyMode } from "../../domain/features";
import { isLedgerSnapshot } from "./ledger-snapshot";
import { isLotterySnapshot } from "./lottery-snapshot";

/**
 * Reads the books of the agencies of a group with the owner's session. The
 * owner is in each one, so the same rules that open their book let them read
 * it here. Read-only: nothing is saved. A book that does not arrive or does
 * not pass the check leaves that agency marked, and the rest still shows.
 */
export async function readBranchBooks(
  client: SupabaseClient,
  agencies: readonly { agencyId: string; name: string; mode: AgencyMode }[],
): Promise<BranchBook[]> {
  const ids = agencies.map((agency) => agency.agencyId);
  if (ids.length === 0) {
    return [];
  }
  const racing = new Map<string, unknown>();
  const lottery = new Map<string, unknown>();
  const { data: racingRows, error: racingError } = await client.from("ledgers").select("agency_id, snapshot").in("agency_id", ids);
  if (!racingError && Array.isArray(racingRows)) {
    for (const row of racingRows as { agency_id: unknown; snapshot: unknown }[]) {
      if (typeof row.agency_id === "string") {
        racing.set(row.agency_id, row.snapshot);
      }
    }
  }
  const lotteryIds = agencies.filter((agency) => agency.mode !== "racing").map((agency) => agency.agencyId);
  if (lotteryIds.length > 0) {
    const { data: lotteryRows, error: lotteryError } = await client
      .from("lottery_ledgers")
      .select("agency_id, snapshot")
      .in("agency_id", lotteryIds);
    if (!lotteryError && Array.isArray(lotteryRows)) {
      for (const row of lotteryRows as { agency_id: unknown; snapshot: unknown }[]) {
        if (typeof row.agency_id === "string") {
          lottery.set(row.agency_id, row.snapshot);
        }
      }
    }
  }
  return agencies.map((agency) => {
    const racingBook = racing.get(agency.agencyId);
    const lotteryBook = lottery.get(agency.agencyId);
    return {
      agencyId: agency.agencyId,
      name: agency.name,
      mode: agency.mode,
      racing: isLedgerSnapshot(racingBook) && racingBook.agencyId === agency.agencyId ? racingBook : null,
      lottery: isLotterySnapshot(lotteryBook) && lotteryBook.agencyId === agency.agencyId ? lotteryBook : null,
    };
  });
}
