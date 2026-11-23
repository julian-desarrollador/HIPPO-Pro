import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInMemoryLedgerRepository } from "../../adapters/outbound/in-memory-ledger-repository";
import { LedgerError } from "../../domain/errors";
import { describeLedgerChange } from "./describe-ledger-change";
import { addBettor } from "./manage-bettors";
import { recordBettorPayment, recordBettorPlay } from "./mutate-bettor-ledger";
import { recordDay } from "./record-day";
import { saveCashDay } from "./save-cash-day";
import { saveScheduleDay } from "./save-schedule-day";
import { buildScheduleReport } from "./build-schedule-report";
import { lotteryCashMachine, summarizeCashDay } from "./summarize-cash-day";
import { summarizeMonth } from "./summarize-month";

const at = "2026-10-17T21:40:00.000Z";

type TicketDay = {
  id: string;
  date: string;
  terminalId: "1" | "2";
  soldByGame: Record<string, number>;
  prizesByGame: Record<string, number>;
  cancelledByGame: Record<string, number>;
};

describe("caja del día con hípica y lotería", () => {
  const ticket: TicketDay[] = [
    {
      id: "2026-10-17|1",
      date: "2026-10-17",
      terminalId: "1",
      soldByGame: { "quiniela-ciudad": 10_000_000, hipica: 5_000_000 },
      prizesByGame: { "quiniela-ciudad": 2_000_000 },
      cancelledByGame: { hipica: 300_000 },
    },
    {
      id: "2026-10-17|2",
      date: "2026-10-17",
      terminalId: "2",
      soldByGame: { "quini-6": 1_000_000 },
      prizesByGame: {},
      cancelledByGame: {},
    },
    {
      id: "2026-10-18|1",
      date: "2026-10-18",
      terminalId: "1",
      soldByGame: { "quiniela-ciudad": 9_999_900 },
      prizesByGame: {},
      cancelledByGame: {},
    },
  ];

  it("la boleta del día entra a la caja, una fila por terminal, con todos los juegos", () => {
    const lines = lotteryCashMachine(ticket, "2026-10-17", "Lotería y hípica");
    assert.deepEqual(
      lines.map((line) => [line.terminalId, line.soldCents, line.paidCents, line.cancelledCents]),
      [
        ["1", 15_000_000, 2_000_000, 300_000],
        ["2", 1_000_000, 0, 0],
      ],
    );
  });

  it("vendido, pagado y anulado de la caja salen de lo cargado en la boleta", () => {
    const repository = createInMemoryLedgerRepository();
    const summary = summarizeCashDay(repository.load(), "2026-10-17", undefined, (day) => lotteryCashMachine(ticket, day, "Lotería y hípica"));
    const line = (key: string) => [...summary.plus, ...summary.minus].find((item) => item.key === key)?.cents;
    assert.equal(line("sold"), 16_000_000);
    assert.equal(line("paid"), 2_000_000);
    assert.equal(line("cancelled"), 300_000);
    assert.equal(summary.machine.length, 2);
    assert.equal(summary.machine[0]?.racetrackName, "Lotería y hípica");
  });

  it("sin la boleta, la caja es la de siempre", () => {
    const repository = createInMemoryLedgerRepository();
    const withTicket = summarizeCashDay(repository.load(), "2026-10-19", undefined, (day) => lotteryCashMachine(ticket, day, "Lotería y hípica"));
    const without = summarizeCashDay(repository.load(), "2026-10-19");
    assert.deepEqual(withTicket, without);
  });
});

describe("caja del día: lo que ganó el apostador", () => {
  it("el dividendo entra a Cobro de deudas, junto con los pagos, y sube el total", () => {
    const repository = createInMemoryLedgerRepository();
    const bettor = addBettor(repository, { name: "Ruso" });
    recordBettorPayment(repository, { bettorId: bettor.id, date: "2026-11-02", amountCents: 500_000 });
    const before = summarizeCashDay(repository.load(), "2026-11-02");
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-11-02", amountCents: 3_120_000, payoutCents: 1_000_000 });
    const summary = summarizeCashDay(repository.load(), "2026-11-02");
    assert.equal(summary.plus.find((line) => line.key === "collections")?.cents, 1_500_000);
    assert.deepEqual(
      summary.collections.map((line) => [line.kind, line.cents]),
      [
        ["payment", 500_000],
        ["won", 1_000_000],
      ],
    );
    assert.equal(summary.minus.find((line) => line.key === "debts")?.cents, 3_120_000);
    assert.equal(summary.totalCents - before.totalCents, 1_000_000 - 3_120_000);
  });

  it("la caja del día siguiente propone el total que ya cuenta lo que ganó", () => {
    const repository = createInMemoryLedgerRepository();
    const bettor = addBettor(repository, { name: "Ruso" });
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-11-02", amountCents: 100_000, payoutCents: 1_000_000 });
    saveCashDay(repository, {
      date: "2026-11-02",
      actorName: "Fede",
      at,
      openingCents: 100_000,
      commissionCents: 0,
      otherSalesCents: 0,
      salesTaxCents: 0,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      incomes: [],
      expenses: [],
    });
    assert.equal(summarizeCashDay(repository.load(), "2026-11-03").suggestedOpeningCents, 1_000_000);
  });

  it("un día sin dividendo no suma nada en Cobro de deudas", () => {
    const repository = createInMemoryLedgerRepository();
    const bettor = addBettor(repository, { name: "Ruso" });
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-11-02", amountCents: 3_120_000, payoutCents: 0 });
    const summary = summarizeCashDay(repository.load(), "2026-11-02");
    assert.equal(summary.plus.find((line) => line.key === "collections")?.cents, 0);
    assert.equal(summary.collections.length, 0);
  });
});

describe("caja por turno", () => {
  const blank = {
    actorName: "Fede",
    at,
    commissionCents: 0,
    otherSalesCents: 0,
    salesTaxCents: 0,
    otherPaymentsCents: 0,
    bankOutCents: 0,
    personalWithdrawalCents: 0,
    incomes: [],
    expenses: [],
  };
  const line = (summary: ReturnType<typeof summarizeCashDay>, key: string) =>
    [...summary.plus, ...summary.minus].find((item) => item.key === key)?.cents;

  function twoShifts() {
    const repository = createInMemoryLedgerRepository();
    saveCashDay(repository, { ...blank, date: "2026-11-09", openingCents: 500_000 });
    recordDay(repository, { date: "2026-11-10", racetrackId: "san-isidro", terminalId: "1", soldCents: 10_000_000, cancelledCents: 100_000, paidCents: 2_000_000 });
    recordDay(repository, { date: "2026-11-10", racetrackId: "san-isidro", terminalId: "2", soldCents: 6_000_000, cancelledCents: 0, paidCents: 1_000_000 });
    const bettor = addBettor(repository, { name: "Ruso" });
    recordBettorPayment(repository, { bettorId: bettor.id, date: "2026-11-10", amountCents: 300_000 });
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-11-10", amountCents: 200_000, payoutCents: 0 });
    return repository;
  }

  function closeBoth() {
    const repository = twoShifts();
    saveCashDay(repository, { ...blank, date: "2026-11-10", terminalId: "1", openingCents: 500_000, otherSalesCents: 100_000, otherPaymentsCents: 50_000 });
    saveCashDay(repository, {
      ...blank,
      date: "2026-11-10",
      terminalId: "2",
      openingCents: 8_450_000,
      otherSalesCents: 200_000,
      otherPaymentsCents: 70_000,
      countedCents: 13_000_000,
    });
    return repository;
  }

  it("cada turno ve solo la venta de máquina de su terminal", () => {
    const snapshot = twoShifts().load();
    const first = summarizeCashDay(snapshot, "2026-11-10", undefined, undefined, "1");
    const second = summarizeCashDay(snapshot, "2026-11-10", undefined, undefined, "2");
    assert.deepEqual([line(first, "sold"), line(first, "paid"), line(first, "cancelled")], [10_000_000, 2_000_000, 100_000]);
    assert.deepEqual([line(second, "sold"), line(second, "paid"), line(second, "cancelled")], [6_000_000, 1_000_000, 0]);
    assert.deepEqual(first.shifts, ["1", "2"]);
    assert.equal(line(summarizeCashDay(snapshot, "2026-11-10"), "sold"), 16_000_000);
  });

  it("con la boleta, cada turno ve solo la fila de su terminal", () => {
    const repository = createInMemoryLedgerRepository();
    const ticket: TicketDay[] = [
      { id: "2026-11-10|1", date: "2026-11-10", terminalId: "1", soldByGame: { "quiniela-ciudad": 4_000_000 }, prizesByGame: {}, cancelledByGame: {} },
      { id: "2026-11-10|2", date: "2026-11-10", terminalId: "2", soldByGame: { hipica: 3_000_000 }, prizesByGame: { hipica: 500_000 }, cancelledByGame: {} },
    ];
    const extra = (day: string) => lotteryCashMachine(ticket, day, "Lotería y hípica");
    const second = summarizeCashDay(repository.load(), "2026-11-10", undefined, extra, "2");
    assert.equal(line(second, "sold"), 3_000_000);
    assert.equal(line(second, "paid"), 500_000);
    assert.deepEqual(second.machine.map((item) => item.terminalId), ["2"]);
  });

  it("el primer turno propone el cierre del día anterior y el segundo el total del primero", () => {
    const repository = twoShifts();
    const first = summarizeCashDay(repository.load(), "2026-11-10", undefined, undefined, "1");
    assert.equal(first.suggestedOpeningCents, 500_000);
    assert.equal(first.suggestedFrom, "previous-day");
    saveCashDay(repository, { ...blank, date: "2026-11-10", terminalId: "1", openingCents: 500_000, otherSalesCents: 100_000, otherPaymentsCents: 50_000 });
    const closedFirst = summarizeCashDay(repository.load(), "2026-11-10", undefined, undefined, "1");
    assert.equal(closedFirst.totalCents, 8_450_000);
    const second = summarizeCashDay(repository.load(), "2026-11-10", undefined, undefined, "2");
    assert.equal(second.suggestedOpeningCents, 8_450_000);
    assert.equal(second.suggestedFrom, "1");
    assert.equal(second.openingCents, 8_450_000);
  });

  it("las cuentas corrientes entran solo en el último turno", () => {
    const snapshot = twoShifts().load();
    const first = summarizeCashDay(snapshot, "2026-11-10", undefined, undefined, "1");
    const second = summarizeCashDay(snapshot, "2026-11-10", undefined, undefined, "2");
    assert.equal(first.accountsTerminalId, "2");
    assert.equal(line(first, "collections"), 0);
    assert.equal(line(first, "debts"), 0);
    assert.equal(line(second, "collections"), 300_000);
    assert.equal(line(second, "debts"), 200_000);
  });

  it("todo el día suma los turnos, no se tipea y da lo mismo que el último turno", () => {
    const snapshot = closeBoth().load();
    const second = summarizeCashDay(snapshot, "2026-11-10", undefined, undefined, "2");
    assert.equal(second.totalCents, 13_680_000);
    const day = summarizeCashDay(snapshot, "2026-11-10");
    assert.equal(day.locked, "sum");
    assert.equal(day.openingCents, 500_000);
    assert.equal(line(day, "other-sales"), 300_000);
    assert.equal(line(day, "other-payments"), 120_000);
    assert.equal(line(day, "collections"), 300_000);
    assert.equal(line(day, "debts"), 200_000);
    assert.equal(day.totalCents, second.totalCents);
    assert.equal(day.countedCents, 13_000_000);
    assert.equal(day.differenceCents, -680_000);
    assert.deepEqual(
      day.byShift["other-sales"]?.map((item) => [item.terminalId, item.cents]),
      [
        ["1", 100_000],
        ["2", 200_000],
      ],
    );
    assert.equal(day.plus.find((item) => item.key === "other-sales")?.source, "de los turnos");
  });

  it("el día siguiente propone el total de todo el día", () => {
    const snapshot = closeBoth().load();
    assert.equal(summarizeCashDay(snapshot, "2026-11-11").suggestedOpeningCents, 13_680_000);
  });

  it("un día se cierra de una sola manera: por turno o en una sola caja", () => {
    const repository = closeBoth();
    assert.throws(
      () => saveCashDay(repository, { ...blank, date: "2026-11-10", openingCents: 500_000 }),
      (error: unknown) => error instanceof LedgerError && error.code === "cash-by-shift",
    );
    assert.throws(
      () => saveCashDay(repository, { ...blank, date: "2026-11-09", terminalId: "1", openingCents: 500_000 }),
      (error: unknown) => error instanceof LedgerError && error.code === "cash-day-closed",
    );
    assert.equal(summarizeCashDay(repository.load(), "2026-11-09", undefined, undefined, "1").locked, "day-closed");
  });

  it("el historial dice de qué terminal es la caja", () => {
    const repository = twoShifts();
    const before = repository.load();
    saveCashDay(repository, { ...blank, date: "2026-11-10", terminalId: "2", openingCents: 100_000 });
    assert.match(describeLedgerChange(before, repository.load()) ?? "", /Guardó la caja de Terminal 2 del/);
  });

  it("con una sola terminal, la caja del día es la de siempre", () => {
    const repository = createInMemoryLedgerRepository();
    recordDay(repository, { date: "2026-11-10", racetrackId: "san-isidro", terminalId: "1", soldCents: 1_000_000, cancelledCents: 0, paidCents: 0 });
    const summary = summarizeCashDay(repository.load(), "2026-11-10");
    assert.equal(summary.locked, null);
    assert.equal(line(summary, "sold"), 1_000_000);
    assert.equal(summary.plus.find((item) => item.key === "other-sales")?.source, "");
  });
});

describe("caja del día", () => {
  it("cierra la planilla del 17/10 y no mueve agosto", () => {
    const repository = createInMemoryLedgerRepository();
    const august = summarizeMonth(repository.load(), "2026-08");
    recordDay(repository, {
      date: "2026-10-17",
      racetrackId: "san-isidro",
      terminalId: "1",
      soldCents: 164_360_000,
      cancelledCents: 5_800_000,
      paidCents: 115_535_000,
    });
    const bettor = addBettor(repository, { name: "Ruso" });
    const other = addBettor(repository, { name: "Gaston" });
    recordBettorPayment(repository, { bettorId: bettor.id, date: "2026-10-17", amountCents: 440_000 });
    recordBettorPayment(repository, { bettorId: other.id, date: "2026-10-17", amountCents: 2_100_000 });
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-10-17", amountCents: 23_390_000, payoutCents: 0 });
    const before = repository.load();
    saveCashDay(repository, {
      date: "2026-10-17",
      actorName: "Fede",
      at,
      openingCents: 102_834_900,
      commissionCents: 16_436_000,
      otherSalesCents: 0,
      salesTaxCents: 580_000,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      incomes: [],
      expenses: [{ detail: "Almuerzo", amountCents: 1_850_000 }],
    });
    const summary = summarizeCashDay(repository.load(), "2026-10-17");
    assert.equal(summary.plusCents, 286_170_900);
    assert.equal(summary.minusCents, 147_155_000);
    assert.equal(summary.totalCents, 139_015_900);
    const later = summarizeMonth(repository.load(), "2026-08");
    assert.equal(later.netCents, august.netCents);
    assert.equal(later.billingCents, august.billingCents);
    assert.equal(later.outflowCents, august.outflowCents);
    assert.equal(later.balanceCents, august.balanceCents);
    assert.match(describeLedgerChange(before, repository.load()) ?? "", /Guardó la caja/);
  });

  it("arma la planilla del 17/10 con el borrador, antes de guardar", () => {
    const repository = createInMemoryLedgerRepository();
    recordDay(repository, {
      date: "2026-10-17",
      racetrackId: "san-isidro",
      terminalId: "1",
      soldCents: 164_360_000,
      cancelledCents: 5_800_000,
      paidCents: 115_535_000,
    });
    const bettor = addBettor(repository, { name: "Ruso" });
    const other = addBettor(repository, { name: "Gaston" });
    recordBettorPayment(repository, { bettorId: bettor.id, date: "2026-10-17", amountCents: 440_000 });
    recordBettorPayment(repository, { bettorId: other.id, date: "2026-10-17", amountCents: 2_100_000 });
    recordBettorPlay(repository, { bettorId: bettor.id, date: "2026-10-17", amountCents: 23_390_000, payoutCents: 0 });
    const summary = summarizeCashDay(repository.load(), "2026-10-17", {
      openingCents: 102_834_900,
      commissionCents: 16_436_000,
      otherSalesCents: 0,
      salesTaxCents: 580_000,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      countedCents: null,
      incomes: [],
      expenses: [{ id: "almuerzo", detail: "Almuerzo", amountCents: 1_850_000 }],
    });
    assert.equal(summary.saved, false);
    assert.equal(summary.plusCents, 286_170_900);
    assert.equal(summary.minusCents, 147_155_000);
    assert.equal(summary.totalCents, 139_015_900);
    assert.equal(summary.differenceCents, null);
  });

  it("suma las dos terminales del mismo día", () => {
    const repository = createInMemoryLedgerRepository();
    recordDay(repository, {
      date: "2026-10-18",
      racetrackId: "san-isidro",
      terminalId: "1",
      soldCents: 100_000,
      cancelledCents: 10_000,
      paidCents: 20_000,
    });
    recordDay(repository, {
      date: "2026-10-18",
      racetrackId: "san-isidro",
      terminalId: "2",
      soldCents: 50_000,
      cancelledCents: 5_000,
      paidCents: 7_000,
    });
    const bettor = addBettor(repository, { name: "Ruso" });
    recordBettorPayment(repository, { bettorId: bettor.id, date: "2026-10-18", amountCents: 8_000 });
    const summary = summarizeCashDay(repository.load(), "2026-10-18");
    assert.equal(summary.plus.find((line) => line.key === "sold")?.cents, 150_000);
    assert.equal(summary.minus.find((line) => line.key === "cancelled")?.cents, 15_000);
    assert.equal(summary.minus.find((line) => line.key === "paid")?.cents, 27_000);
    assert.equal(summary.machine.length, 2);
    assert.equal(summary.machine[0]?.terminalId, "1");
    assert.equal(summary.machine[1]?.terminalId, "2");
    assert.equal(summary.machine[0]?.racetrackName, "San Isidro");
    assert.equal(summary.collections[0]?.bettorId, bettor.id);
    assert.equal(summary.minus.find((line) => line.key === "expenses")?.source, "de Gastos de la caja");
  });

  it("propone como inicio el total de la caja anterior", () => {
    const repository = createInMemoryLedgerRepository();
    saveCashDay(repository, {
      date: "2026-10-17",
      actorName: "Fede",
      at,
      openingCents: 102_834_900,
      commissionCents: 16_436_000,
      otherSalesCents: 0,
      salesTaxCents: 580_000,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      incomes: [],
      expenses: [{ detail: "Almuerzo", amountCents: 1_850_000 }],
    });
    recordDay(repository, {
      date: "2026-10-17",
      racetrackId: "san-isidro",
      soldCents: 164_360_000,
      cancelledCents: 5_800_000,
      paidCents: 115_535_000,
    });
    const closed = summarizeCashDay(repository.load(), "2026-10-17");
    const next = summarizeCashDay(repository.load(), "2026-10-18");
    assert.equal(next.suggestedOpeningCents, closed.totalCents);
    assert.equal(next.openingCents, closed.totalCents);
  });

  it("separa el efectivo del banco del otro efectivo y guarda quién lo cargó", () => {
    const repository = createInMemoryLedgerRepository();
    const before = repository.load();
    const saved = saveCashDay(repository, {
      date: "2026-10-17",
      actorName: "Fede",
      at,
      openingCents: 0,
      commissionCents: 0,
      otherSalesCents: 0,
      salesTaxCents: 0,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      incomes: [
        { id: "banco", kind: "bank", detail: "Cajero", amountCents: 5_000_000 },
        { id: "otro", kind: "other", detail: "", amountCents: 1_000_000 },
      ],
      expenses: [],
    });
    const summary = summarizeCashDay(repository.load(), "2026-10-17");
    assert.equal(summary.plus.find((line) => line.key === "bank-in")?.cents, 5_000_000);
    assert.equal(summary.plus.find((line) => line.key === "other-in")?.cents, 1_000_000);
    assert.equal(summary.incomeTotalCents, 6_000_000);
    assert.equal(summary.totalCents, 6_000_000);
    const bank = saved.incomes.find((income) => income.kind === "bank");
    assert.equal(bank?.createdBy, "Fede");
    assert.equal(bank?.updatedBy, undefined);
    const editedBefore = repository.load();
    const edited = saveCashDay(repository, {
      date: "2026-10-17",
      actorName: "Mati",
      at: "2026-10-17T22:10:00.000Z",
      openingCents: 0,
      commissionCents: 0,
      otherSalesCents: 0,
      salesTaxCents: 0,
      otherPaymentsCents: 0,
      bankOutCents: 0,
      personalWithdrawalCents: 0,
      incomes: saved.incomes.map((income) =>
        income.kind === "bank" ? { id: income.id, kind: income.kind, detail: income.detail, amountCents: 4_000_000 } : income,
      ),
      expenses: [],
    });
    const changed = edited.incomes.find((income) => income.kind === "bank");
    assert.equal(changed?.createdBy, "Fede");
    assert.equal(changed?.updatedBy, "Mati");
    const first = describeLedgerChange(before, editedBefore) ?? "";
    assert.match(first, /en efectivo del banco/);
    assert.match(first, /en otro efectivo/);
    const editedText = describeLedgerChange(editedBefore, repository.load()) ?? "";
    assert.match(editedText, /Cambió un ingreso de/);
    assert.match(editedText, /efectivo del banco/);
  });
});

describe("calendario", () => {
  it("nombra el hipódromo, las personas y el día sin actividad", () => {
    const repository = createInMemoryLedgerRepository();
    saveScheduleDay(repository, {
      date: "2026-10-01",
      racetrackIds: ["san-isidro"],
      people: [{ id: "ana", name: "Ana" }],
      inactive: false,
    });
    saveScheduleDay(repository, {
      date: "2026-10-02",
      racetrackIds: ["palermo"],
      people: [
        { id: "ana", name: "Ana" },
        { id: "luis", name: "Luis" },
      ],
      inactive: false,
    });
    saveScheduleDay(repository, { date: "2026-10-06", racetrackIds: [], people: [], inactive: true });
    const report = buildScheduleReport(repository.load(), "2026-10", "Agencia Dolores");
    assert.match(report ?? "", /HippoPro · Agencia Dolores · Octubre 2026/);
    assert.match(report ?? "", /Jue 1 · San Isidro · Ana/);
    assert.match(report ?? "", /Vie 2 · Palermo · Ana, Luis/);
    assert.match(report ?? "", /Mar 6 · Sin actividad/);
    assert.throws(
      () => saveScheduleDay(repository, { date: "2026-10-03", racetrackIds: ["san-isidro"], people: [], inactive: false }),
      (error: unknown) => error instanceof LedgerError && error.code === "schedule-person-required",
    );
  });
});
