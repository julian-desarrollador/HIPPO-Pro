import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInMemoryLedgerRepository } from "../../adapters/outbound/in-memory-ledger-repository";
import { createInMemoryLotteryRepository } from "../../adapters/outbound/in-memory-lottery-repository";
import { createEmptyAgencySnapshot } from "../../adapters/outbound/starting-snapshot";
import { activateLottery } from "./lottery-activate";
import { recordLotteryDay } from "./lottery-sales";
import { summarizeBranches, type BranchBook } from "./summarize-branches";
import { summarizeMonth } from "./summarize-month";

const at = "2026-08-01T12:00:00.000Z";

function northLottery() {
  const repository = createInMemoryLotteryRepository();
  activateLottery(repository, { agencyId: "dolores-norte", role: "owner", actorName: "Fede", at, month: "2026-08" });
  recordLotteryDay(repository, { date: "2026-08-10", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 10_000_000 }] });
  return repository.load();
}

describe("mis sucursales", () => {
  const dolores = createInMemoryLedgerRepository().load();
  const august = summarizeMonth(dolores, "2026-08");

  it("cada agencia muestra su mes y el grupo los suma", () => {
    const books: BranchBook[] = [
      { agencyId: "agencia-dolores", name: "Agencia Dolores", mode: "racing", racing: dolores, lottery: null },
      {
        agencyId: "dolores-norte",
        name: "Dolores Norte",
        mode: "both",
        racing: createEmptyAgencySnapshot("dolores-norte", new Date("2026-08-01T12:00:00Z")),
        lottery: northLottery(),
      },
    ];
    const month = summarizeBranches(books, "2026-08");
    assert.equal(month.rows[0]?.earningsCents, august.billingCents);
    assert.equal(month.rows[0]?.balanceCents, august.balanceCents);
    assert.equal(month.rows[1]?.earningsCents, 2_000_000);
    assert.equal(month.total.earningsCents, august.billingCents + 2_000_000);
    assert.equal(month.total.agencyExpenseCents, august.agencyExpenseCents);
    assert.equal(month.total.balanceCents, august.balanceCents + 2_000_000);
    assert.equal(month.failedCount, 0);
  });

  it("agosto de Agencia Dolores da lo mismo que en su Resultado", () => {
    const month = summarizeBranches([{ agencyId: "agencia-dolores", name: "Agencia Dolores", mode: "racing", racing: dolores, lottery: null }], "2026-08");
    assert.equal(month.total.earningsCents, 804_206_625);
    assert.equal(month.total.earningsCents, august.billingCents);
    assert.equal(month.total.partnerWithdrawalCents, august.partnerWithdrawalCents);
  });

  it("una sucursal de lotería que todavía no la activó da cero", () => {
    const month = summarizeBranches(
      [{ agencyId: "sur", name: "Sur", mode: "lottery", racing: createEmptyAgencySnapshot("sur"), lottery: null }],
      "2026-08",
    );
    assert.equal(month.rows[0]?.failed, false);
    assert.equal(month.total.earningsCents, 0);
  });

  it("un libro que no se pudo leer queda marcado y no entra al total", () => {
    const month = summarizeBranches(
      [
        { agencyId: "agencia-dolores", name: "Agencia Dolores", mode: "racing", racing: dolores, lottery: null },
        { agencyId: "sur", name: "Sur", mode: "racing", racing: null, lottery: null },
      ],
      "2026-08",
    );
    assert.equal(month.rows[1]?.failed, true);
    assert.equal(month.failedCount, 1);
    assert.equal(month.total.earningsCents, august.billingCents);
  });
});
