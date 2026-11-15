import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInMemoryLedgerRepository } from "../../adapters/outbound/in-memory-ledger-repository";
import { createInMemoryLotteryRepository } from "../../adapters/outbound/in-memory-lottery-repository";
import { lotterySync, openLotteryLedger, type LotteryRemote } from "../../adapters/outbound/lottery-ledger";
import type { LedgerRemoteRow } from "../../adapters/outbound/agency-ledger";
import { LedgerError } from "../../domain/errors";
import { LOTTERY_GAMES, settleLotterySale, withTicketGames, type LotterySnapshot } from "../../domain/lottery";
import { activateLottery } from "./lottery-activate";
import { describeLotteryChange, withLotteryAudit } from "./lottery-audit";
import { recordLotteryDeposit, removeLotteryDeposit } from "./lottery-deposits";
import { recordLotteryExpense } from "./lottery-expenses";
import { updateLotteryCommission } from "./lottery-games";
import { lotteryStartingStep, postponeLotteryOpening, setLotteryOpening } from "./lottery-opening";
import { previewLotteryDay, recordLotteryDay, removeLotteryDay, updateLotteryDay } from "./lottery-sales";
import { combineAgencyMonth, listLotteryDays, summarizeLotteryMonth } from "./lottery-summary";
import { summarizeMonth } from "./summarize-month";

const at = "2026-10-21T22:00:00.000Z";

function activeRepository() {
  const repository = createInMemoryLotteryRepository();
  activateLottery(repository, { agencyId: "agencia-dolores", role: "owner", actorName: "Fede", at, month: "2026-10" });
  return repository;
}

const hundredThousandEach = LOTTERY_GAMES.map((game) => ({ gameId: game.id, soldCents: 10_000_000 }));

function hasCode(code: LedgerError["code"]) {
  return (error: unknown) => error instanceof LedgerError && error.code === code;
}

describe("quiniela: activar", () => {
  it("el dueño la activa con los juegos de la boleta y el saldo en cero", () => {
    const repository = activeRepository();
    const snapshot = repository.load();
    assert.ok(snapshot);
    assert.deepEqual(
      snapshot.games.map((game) => [game.name, game.commissionBasisPoints]),
      LOTTERY_GAMES.map((game) => [game.name, game.commissionBasisPoints]),
    );
    assert.equal(snapshot.openingCents, 0);
    assert.equal(snapshot.audit.length, 1);
    assert.equal(snapshot.audit[0]?.summary, "Activó la quiniela.");
    assert.equal(snapshot.audit[0]?.actorName, "Fede");
  });

  it("un operador no la puede activar", () => {
    const repository = createInMemoryLotteryRepository();
    assert.throws(
      () => activateLottery(repository, { agencyId: "agencia-dolores", role: "operator", actorName: "Op", at, month: "2026-10" }),
      hasCode("lottery-owner-only"),
    );
    assert.equal(repository.load(), null);
  });

  it("sin activar no se puede cargar", () => {
    const repository = createInMemoryLotteryRepository();
    assert.throws(
      () => recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach }),
      hasCode("lottery-inactive"),
    );
  });
});

describe("quiniela: cuentas", () => {
  it("la comisión sale de las apuestas y a depositar resta premios y anulaciones", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach });
    const summary = summarizeLotteryMonth(repository.load()!, "2026-10");
    assert.deepEqual(
      summary.games.map((game) => game.name),
      [
        "Quiniela Ciudad",
        "Quini 6",
        "Loto Plus",
        "Quiniela Poceada",
        "Hípica",
        "Loto 5 Plus",
        "Brinco",
        "Tombolina",
        "La Grande de la Ciudad",
        "Prode",
        "Quiniela YA",
      ],
    );
    assert.deepEqual(
      summary.games.map((game) => game.commissionCents),
      [2_000_000, 1_400_000, 1_400_000, 2_000_000, 675_000, 1_400_000, 1_400_000, 1_400_000, 1_400_000, 1_400_000, 1_400_000],
    );
    assert.equal(
      summary.games.slice(-4).reduce((total, game) => total + game.commissionCents, 0),
      4 * 1_400_000,
    );
    assert.equal(summary.soldCents, 110_000_000);
    assert.equal(summary.commissionCents, 15_875_000);
    assert.equal(summary.amountToDepositCents, 94_125_000);
    assert.equal(summary.owedCents, 94_125_000);
    assert.deepEqual(
      settleLotterySale({ soldCents: 11_200_000, prizesCents: 0, cancelledCents: 400_000, commissionBasisPoints: 1400 }),
      { commissionCents: 1_568_000, amountToDepositCents: 9_232_000 },
    );
  });

  it("un juego viejo con ventas queda en el saldo y no en la tabla", () => {
    const repository = activeRepository();
    const snapshot = repository.load()!;
    repository.save({
      ...snapshot,
      games: [
        { id: "quiniela", name: "Quiniela", commissionBasisPoints: 2000 },
        { id: "plus", name: "Plus", commissionBasisPoints: 2000 },
        { id: "telekino", name: "Telekino", commissionBasisPoints: 1500 },
      ],
      sales: [
        {
          id: "sale-plus",
          agencyId: snapshot.agencyId,
          date: "2026-10-21",
          terminalId: "1",
          gameId: "plus",
          soldCents: 1_000_000,
          prizesCents: 0,
          cancelledCents: 0,
          commissionBasisPoints: 2000,
        },
      ],
    });
    const aligned = withTicketGames(repository.load()!);
    assert.equal(aligned.games.some((game) => game.id === "telekino"), false);
    assert.equal(aligned.games.at(-1)?.name, "Plus");
    assert.deepEqual(
      aligned.games.slice(0, LOTTERY_GAMES.length).map((game) => game.id),
      LOTTERY_GAMES.map((game) => game.id),
    );
    const summary = summarizeLotteryMonth(aligned, "2026-10");
    assert.equal(summary.games.some((game) => game.gameId === "plus"), false);
    assert.equal(summary.soldCents, 1_000_000);
    assert.equal(summary.commissionCents, 200_000);
    assert.equal(withTicketGames(aligned), aligned);
  });

  it("un libro con los siete juegos recibe los cuatro nuevos y conserva el porcentaje del dueño", () => {
    const repository = activeRepository();
    const snapshot = repository.load()!;
    repository.save({
      ...snapshot,
      games: [
        { id: "quiniela-ciudad", name: "Quiniela Ciudad", commissionBasisPoints: 2000 },
        { id: "quini-6", name: "Quini 6", commissionBasisPoints: 1400 },
        { id: "loto-plus", name: "Loto Plus", commissionBasisPoints: 1500 },
        { id: "quiniela-poceada", name: "Quiniela Poceada", commissionBasisPoints: 2000 },
        { id: "hipica", name: "Hípica", commissionBasisPoints: 0 },
        { id: "loto-5-plus", name: "Loto 5 Plus", commissionBasisPoints: 1400 },
        { id: "brinco", name: "Brinco", commissionBasisPoints: 1400 },
      ],
      sales: [
        {
          id: "sale-loto",
          agencyId: snapshot.agencyId,
          date: "2026-10-21",
          terminalId: "1",
          gameId: "loto-plus",
          soldCents: 10_000_000,
          prizesCents: 0,
          cancelledCents: 0,
          commissionBasisPoints: 1400,
        },
      ],
    });
    const aligned = withTicketGames(repository.load()!);
    assert.deepEqual(
      aligned.games.map((game) => game.id),
      [
        "quiniela-ciudad",
        "quini-6",
        "loto-plus",
        "quiniela-poceada",
        "hipica",
        "loto-5-plus",
        "brinco",
        "tombolina",
        "la-grande",
        "prode",
        "quiniela-ya",
      ],
    );
    assert.equal(aligned.games.find((game) => game.id === "loto-plus")?.commissionBasisPoints, 1500);
    assert.deepEqual(
      aligned.games.slice(-4).map((game) => [game.name, game.commissionBasisPoints]),
      [
        ["Tombolina", 1400],
        ["La Grande de la Ciudad", 1400],
        ["Prode", 1400],
        ["Quiniela YA", 1400],
      ],
    );
    assert.equal(aligned.sales.length, 1);
    assert.equal(aligned.sales[0]?.soldCents, 10_000_000);
    assert.equal(aligned.sales[0]?.commissionBasisPoints, 1400);
  });

  it("Hípica en el 0% de antes pasa una sola vez a 6,75%, y las ventas ya cargadas no cambian", () => {
    const repository = activeRepository();
    const snapshot = repository.load()!;
    repository.save({
      ...snapshot,
      games: snapshot.games.map((game) => (game.id === "hipica" ? { ...game, commissionBasisPoints: 0 } : game)),
      hipicaDefaultApplied: undefined,
      sales: [
        {
          id: "sale-hipica",
          agencyId: snapshot.agencyId,
          date: "2026-10-21",
          terminalId: "1",
          gameId: "hipica",
          soldCents: 10_000_000,
          prizesCents: 0,
          cancelledCents: 0,
          commissionBasisPoints: 0,
        },
      ],
    });
    const moved = withTicketGames(repository.load()!);
    assert.equal(moved.games.find((game) => game.id === "hipica")?.commissionBasisPoints, 675);
    assert.equal(moved.hipicaDefaultApplied, true);
    assert.equal(moved.sales[0]?.commissionBasisPoints, 0);
    assert.equal(summarizeLotteryMonth(moved, "2026-10").commissionCents, 0);
    assert.equal(withTicketGames(moved), moved);
  });

  it("después de eso, un 0% que pone el dueño queda", () => {
    const repository = activeRepository();
    const snapshot = withTicketGames(repository.load()!);
    const ownerZero: LotterySnapshot = {
      ...snapshot,
      games: snapshot.games.map((game) => (game.id === "hipica" ? { ...game, commissionBasisPoints: 0 } : game)),
    };
    assert.equal(withTicketGames(ownerZero).games.find((game) => game.id === "hipica")?.commissionBasisPoints, 0);
  });

  it("un día nuevo de Hípica calcula 6,75%", () => {
    const repository = activeRepository();
    repository.save(withTicketGames(repository.load()!));
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "hipica", soldCents: 10_000_000 }] });
    assert.equal(summarizeLotteryMonth(repository.load()!, "2026-10").commissionCents, 675_000);
  });

  it("el saldo con la lotería resta los depósitos y pasa al mes siguiente", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 10_000_000 }] });
    recordLotteryDeposit(repository, { date: "2026-10-22", amountCents: 5_000_000 });
    const october = summarizeLotteryMonth(repository.load()!, "2026-10");
    assert.equal(october.openingCents, 0);
    assert.equal(october.amountToDepositCents, 8_000_000);
    assert.equal(october.depositsCents, 5_000_000);
    assert.equal(october.owedCents, 3_000_000);
    const november = summarizeLotteryMonth(repository.load()!, "2026-11");
    assert.equal(november.openingCents, 3_000_000);
    assert.equal(november.owedCents, 3_000_000);
  });

  it("la misma terminal no se carga dos veces el mismo día, otra terminal sí", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach });
    assert.throws(
      () => recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach }),
      hasCode("duplicate-lottery-day"),
    );
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "2", amounts: [{ gameId: "loto-plus", soldCents: 500_000 }] });
    const days = listLotteryDays(repository.load()!, "2026-10");
    assert.deepEqual(
      days.map((day) => [day.terminalId, day.soldCents]),
      [
        ["1", 110_000_000],
        ["2", 500_000],
      ],
    );
  });

  it("editar reemplaza lo de esa terminal y conserva el porcentaje ya cargado", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "loto-plus", soldCents: 10_000_000 }] });
    updateLotteryCommission(repository, { gameId: "loto-plus", commissionBasisPoints: 1500 });
    updateLotteryDay(repository, {
      fromDate: "2026-10-21",
      fromTerminalId: "1",
      date: "2026-10-21",
      terminalId: "1",
      amounts: [
        { gameId: "loto-plus", soldCents: 20_000_000 },
        { gameId: "brinco", soldCents: 10_000_000 },
      ],
    });
    const sales = repository.load()!.sales;
    assert.equal(sales.length, 2);
    assert.equal(sales.find((sale) => sale.gameId === "loto-plus")?.commissionBasisPoints, 1400);
    assert.equal(sales.find((sale) => sale.gameId === "brinco")?.commissionBasisPoints, 1400);
    const preview = previewLotteryDay(repository.load()!, [{ gameId: "loto-plus", soldCents: 10_000_000 }]);
    assert.equal(preview.commissionCents, 1_500_000);
    removeLotteryDay(repository, { date: "2026-10-21", terminalId: "1" });
    assert.equal(repository.load()!.sales.length, 0);
  });

  it("sin ningún importe no guarda, y solo premios sí", () => {
    const repository = activeRepository();
    assert.throws(
      () => recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 0 }] }),
      hasCode("empty-entry"),
    );
    recordLotteryDay(repository, {
      date: "2026-10-21",
      terminalId: "1",
      amounts: [{ gameId: "quiniela-ciudad", soldCents: 0, prizesCents: 170_000, cancelledCents: 0 }],
    });
    assert.equal(repository.load()!.sales[0]?.prizesCents, 170_000);
    assert.equal(repository.load()!.sales[0]?.soldCents, 0);
    assert.throws(
      () => recordLotteryDay(repository, { date: "2026-10-21", terminalId: "5", amounts: hundredThousandEach }),
      hasCode("unknown-terminal"),
    );
  });

  it("gastos y retiros de quiniela bajan su saldo del mes", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 10_000_000 }] });
    recordLotteryExpense(repository, { month: "2026-10", paidOn: "2026-10-21", kind: "agency", detail: "Papel", amountCents: 300_000 });
    recordLotteryExpense(repository, { month: "2026-10", paidOn: "2026-10-21", kind: "partner-withdrawal", detail: "", amountCents: 200_000 });
    const summary = summarizeLotteryMonth(repository.load()!, "2026-10");
    assert.equal(summary.agencyExpenseCents, 300_000);
    assert.equal(summary.partnerWithdrawalCents, 200_000);
    assert.equal(summary.balanceCents, 2_000_000 - 500_000);
  });
});

describe("quiniela: la hípica no cambia", () => {
  it("cargar quiniela no toca el libro de hípica ni los totales de agosto", () => {
    const racing = createInMemoryLedgerRepository();
    const before = JSON.stringify(racing.load());
    const august = summarizeMonth(racing.load(), "2026-08");
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-08-10", terminalId: "1", amounts: hundredThousandEach });
    const deposit = recordLotteryDeposit(repository, { date: "2026-08-11", amountCents: 1_000_000 });
    removeLotteryDeposit(repository, deposit.id);
    recordLotteryExpense(repository, { month: "2026-08", paidOn: "2026-08-12", kind: "agency", detail: "", amountCents: 100_000 });
    assert.equal(JSON.stringify(racing.load()), before);
    assert.deepEqual(summarizeMonth(racing.load(), "2026-08"), august);
  });

  it("el total de la agencia suma hípica y quiniela sin cambiar la hípica", () => {
    const august = summarizeMonth(createInMemoryLedgerRepository().load(), "2026-08");
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-08-10", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 10_000_000 }] });
    const month = combineAgencyMonth(august, summarizeLotteryMonth(repository.load()!, "2026-08"));
    assert.equal(month.racing.earningsCents, august.billingCents);
    assert.equal(month.racing.balanceCents, august.balanceCents);
    assert.equal(month.lottery.earningsCents, 2_000_000);
    assert.equal(month.total.earningsCents, august.billingCents + 2_000_000);
    assert.equal(month.total.balanceCents, august.balanceCents + 2_000_000);
  });
});

describe("quiniela: historial", () => {
  it("anota la carga, el depósito y el cambio de porcentaje", () => {
    const repository = activeRepository();
    const before = repository.load()!;
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: [{ gameId: "quiniela-ciudad", soldCents: 10_000_000 }] });
    recordLotteryDeposit(repository, { date: "2026-10-22", amountCents: 5_000_000 });
    updateLotteryCommission(repository, { gameId: "loto-plus", commissionBasisPoints: 1500 });
    const summary = describeLotteryChange(before, repository.load()!);
    assert.match(summary ?? "", /Cargó la quiniela del 21\/10\/2026 en Terminal 1/);
    assert.match(summary ?? "", /Cargó un depósito de .* a la lotería\./);
    assert.match(summary ?? "", /Cambió la comisión de Loto Plus de 14 % a 15 %\./);
    const audited = withLotteryAudit(before, repository.load()!, "operator", at, "Mati");
    assert.equal(audited.audit.length, 2);
    assert.equal(audited.audit[1]?.actorName, "Mati");
  });
});

function createFakeRemote(initial: LedgerRemoteRow | null) {
  let row = initial ? structuredClone(initial) : null;
  const remote: LotteryRemote & { stored: () => LedgerRemoteRow | null; diverge: (version: number) => void } = {
    stored: () => (row ? structuredClone(row) : null),
    diverge(version) {
      if (row) {
        row = { snapshot: row.snapshot, version };
      }
    },
    async read() {
      return row ? structuredClone(row) : null;
    },
    async insert(_agencyId: string, snapshot: LotterySnapshot) {
      if (row) {
        return "exists" as const;
      }
      row = { snapshot: structuredClone(snapshot), version: 1 };
      return "created" as const;
    },
    async update(_agencyId: string, snapshot: LotterySnapshot, expectedVersion: number) {
      if (!row || row.version !== expectedVersion) {
        return "conflict" as const;
      }
      row = { snapshot: structuredClone(snapshot), version: expectedVersion + 1 };
      return expectedVersion + 1;
    },
  };
  return remote;
}

describe("quiniela: libro en la base", () => {
  it("sin fila no está activada, y activar crea la fila", async () => {
    const remote = createFakeRemote(null);
    const repository = await openLotteryLedger(remote, "agencia-dolores");
    assert.equal(repository.load(), null);
    activateLottery(repository, { agencyId: "agencia-dolores", role: "owner", actorName: "Fede", at, month: "2026-10" });
    await lotterySync(repository);
    assert.equal(remote.stored()?.version, 1);
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach });
    await lotterySync(repository);
    assert.equal(remote.stored()?.version, 2);
  });

  it("si otro guardó antes, avisa el conflicto y vuelve a lo guardado", async () => {
    const remote = createFakeRemote(null);
    const repository = await openLotteryLedger(remote, "agencia-dolores");
    activateLottery(repository, { agencyId: "agencia-dolores", role: "owner", actorName: "Fede", at, month: "2026-10" });
    await lotterySync(repository);
    remote.diverge(5);
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach });
    await assert.rejects(lotterySync(repository), hasCode("save-conflict"));
    assert.equal(repository.load()?.sales.length, 0);
  });

  it("no abre una fila de otra agencia", async () => {
    const remote = createFakeRemote(null);
    const other = await openLotteryLedger(remote, "agencia-dolores");
    activateLottery(other, { agencyId: "agencia-dolores", role: "owner", actorName: "Fede", at, month: "2026-10" });
    await lotterySync(other);
    await assert.rejects(openLotteryLedger(remote, "otra-agencia"), hasCode("save-failed"));
  });
});

describe("quiniela: estado de cuenta inicial", () => {
  it("una quiniela recién activada pide el saldo inicial", () => {
    const snapshot = activeRepository().load();
    assert.ok(snapshot);
    assert.equal(lotteryStartingStep(snapshot), "welcome");
  });

  it("el saldo inicial entra en lo que se debe a la lotería, sin comisión", () => {
    const repository = activeRepository();
    const before = repository.load();
    setLotteryOpening(repository, { role: "owner", openingCents: 150_000_000, at });
    const after = repository.load();
    assert.ok(before && after);
    assert.equal(lotteryStartingStep(after), null);
    const summary = summarizeLotteryMonth(after, "2026-10");
    assert.equal(summary.openingCents, 150_000_000);
    assert.equal(summary.owedCents, 150_000_000);
    assert.equal(summary.commissionCents, 0);
    assert.match(describeLotteryChange(before, after) ?? "", /saldo inicial con la lotería/);
  });

  it("si la lotería le debe a la agencia, el saldo es negativo", () => {
    const repository = activeRepository();
    setLotteryOpening(repository, { role: "owner", openingCents: -20_000_000, at });
    const snapshot = repository.load();
    assert.ok(snapshot);
    assert.equal(summarizeLotteryMonth(snapshot, "2026-10").owedCents, -20_000_000);
  });

  it("hacerlo luego deja el recordatorio y el operador no puede cargarlo", () => {
    const repository = activeRepository();
    assert.throws(() => setLotteryOpening(repository, { role: "operator", openingCents: 1, at }), hasCode("lottery-owner-only"));
    postponeLotteryOpening(repository, { role: "owner", at });
    const snapshot = repository.load();
    assert.ok(snapshot);
    assert.equal(lotteryStartingStep(snapshot), "reminder");
  });

  it("con ventas cargadas ya no aparece la bienvenida", () => {
    const repository = activeRepository();
    recordLotteryDay(repository, { date: "2026-10-21", terminalId: "1", amounts: hundredThousandEach });
    const snapshot = repository.load();
    assert.ok(snapshot);
    assert.equal(lotteryStartingStep(snapshot), null);
  });
});

describe("quiniela: mes desde el que carga", () => {
  it("si empieza en septiembre, lo de septiembre pasa a octubre y lo de antes no", () => {
    const repository = activeRepository();
    setLotteryOpening(repository, { role: "owner", openingCents: 50_000_000, startMonth: "2026-09", at });
    recordLotteryDay(repository, { date: "2026-09-10", terminalId: "1", amounts: hundredThousandEach });
    recordLotteryDay(repository, { date: "2026-08-10", terminalId: "1", amounts: hundredThousandEach });
    const snapshot = repository.load();
    assert.ok(snapshot);
    const september = summarizeLotteryMonth(snapshot, "2026-09");
    assert.equal(september.openingCents, 50_000_000);
    assert.equal(summarizeLotteryMonth(snapshot, "2026-10").openingCents, september.owedCents);
    assert.equal(summarizeLotteryMonth(snapshot, "2026-08").openingCents, 0);
  });

  it("no puede empezar después del mes de activación", () => {
    const repository = activeRepository();
    assert.throws(
      () => setLotteryOpening(repository, { role: "owner", openingCents: 0, startMonth: "2026-11", at }),
      hasCode("invalid-start-month"),
    );
  });
});
