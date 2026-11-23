import { bettorPlayAmounts } from "../../domain/bettor-account";
import type { Cents } from "../../domain/money";
import { listRacetracks } from "../../domain/racetracks";
import type { CashDay, CashExpense, CashIncome, CashIncomeKind, LedgerSnapshot, TerminalId } from "../../domain/types";

export type CashSource =
  | ""
  | "de Carga"
  | "de Cuentas"
  | "de Efectivo que entró"
  | "de Gastos de la caja"
  | "de los turnos";

export type CashLine = {
  key: string;
  label: string;
  cents: Cents;
  source: CashSource;
};

export type CashPersonLine = {
  id: string;
  bettorId: string;
  name: string;
  cents: Cents;
  /** payment: what a bettor paid. won: a ticket dividend kept against the debt. debt: what was bet on account. */
  kind: "payment" | "won" | "debt";
};

export type CashMachineLine = {
  id: string;
  racetrackName: string;
  terminalId?: TerminalId;
  soldCents: Cents;
  cancelledCents: Cents;
  paidCents: Cents;
};

/** One shift's part of a hand-typed line, when the whole day adds up the shifts. */
export type CashShiftAmount = {
  terminalId: TerminalId;
  cents: Cents;
};

/**
 * More of the day's machine, kept outside the racing book: in an agency with
 * racing and lottery, the day is loaded on one ticket in the lottery book.
 */
export type ExtraMachine = (date: string) => readonly CashMachineLine[];

/** The minimal shape of a day on the ticket (AgencyDayRow), per terminal. */
type TicketDay = {
  id: string;
  date: string;
  terminalId: TerminalId;
  soldByGame: Readonly<Record<string, Cents>>;
  prizesByGame: Readonly<Record<string, Cents>>;
  cancelledByGame: Readonly<Record<string, Cents>>;
};

function sumValues(values: Readonly<Record<string, Cents>>): Cents {
  return Object.values(values).reduce((total, cents) => total + cents, 0);
}

/**
 * The ticket of one day, as machine lines for the Caja: one per terminal, with
 * every game added up, Hípica included. Paid is the prizes paid.
 */
export function lotteryCashMachine(days: readonly TicketDay[], date: string, name: string): CashMachineLine[] {
  return days
    .filter((day) => day.date === date)
    .map((day) => ({
      id: `ticket-${day.id}`,
      racetrackName: name,
      terminalId: day.terminalId,
      soldCents: sumValues(day.soldByGame),
      cancelledCents: sumValues(day.cancelledByGame),
      paidCents: sumValues(day.prizesByGame),
    }))
    .filter((line) => line.soldCents !== 0 || line.cancelledCents !== 0 || line.paidCents !== 0)
    .sort((left, right) => (left.terminalId ?? "").localeCompare(right.terminalId ?? ""));
}

/** What the screen is typing. The saved day stays in the book until Guardar caja. */
export type CashDayDraft = {
  openingCents: Cents;
  commissionCents: Cents;
  otherSalesCents: Cents;
  salesTaxCents: Cents;
  otherPaymentsCents: Cents;
  bankOutCents: Cents;
  personalWithdrawalCents: Cents;
  countedCents: Cents | null;
  incomes: readonly CashIncome[];
  expenses: readonly CashExpense[];
};

/**
 * sum: the whole day of a date closed by shift; it adds up the shifts and is not typed.
 * day-closed: a shift of a date already closed in one cash, for the whole day.
 */
export type CashLock = "sum" | "day-closed";

export type CashSummary = {
  date: string;
  /** The shift, or undefined for the whole day. */
  terminalId?: TerminalId;
  saved: boolean;
  plus: CashLine[];
  minus: CashLine[];
  plusCents: Cents;
  minusCents: Cents;
  totalCents: Cents;
  countedCents: Cents | null;
  differenceCents: Cents | null;
  suggestedOpeningCents: Cents | null;
  /** Where the suggested opening comes from: the shift before, or the day before. */
  suggestedFrom: TerminalId | "previous-day" | null;
  openingCents: Cents;
  incomes: CashIncome[];
  incomeTotalCents: Cents;
  expenses: CashExpense[];
  collections: CashPersonLine[];
  debts: CashPersonLine[];
  machine: CashMachineLine[];
  /** The shifts of the date: terminals with Carga or with a shift close. */
  shifts: TerminalId[];
  /** The shift whose cash holds Cuentas corrientes: the last one. Undefined for the whole day. */
  accountsTerminalId?: TerminalId;
  locked: CashLock | null;
  /** In the sum, each hand-typed line split by shift. */
  byShift: Record<string, CashShiftAmount[]>;
};

export function incomeKindLabel(kind: CashIncomeKind): string {
  if (kind === "bank") {
    return "Efectivo del banco";
  }
  if (kind === "partner") {
    return "Efectivo de un socio";
  }
  return "Otro efectivo";
}

function sumKind(incomes: readonly CashIncome[], kind: CashIncomeKind): Cents {
  return incomes.filter((income) => income.kind === kind).reduce((total, income) => total + income.amountCents, 0);
}

/** Which part of the day a cash covers. A shift sees its terminal; Cuentas only go to the last shift. */
type CashScope = { terminalId?: TerminalId; withAccounts: boolean };

const wholeDay: CashScope = { withAccounts: true };

type Automatic = {
  soldCents: Cents;
  cancelledCents: Cents;
  paidCents: Cents;
  collections: CashPersonLine[];
  debts: CashPersonLine[];
  machine: CashMachineLine[];
};

function automatic(snapshot: LedgerSnapshot, date: string, extra: ExtraMachine | undefined, scope: CashScope): Automatic {
  const tracks = new Map(listRacetracks(snapshot).map((track) => [track.id, track.name]));
  const machine: CashMachineLine[] = [];
  for (const day of snapshot.days) {
    if (day.agencyId !== snapshot.agencyId || day.date !== date) {
      continue;
    }
    machine.push({
      id: day.id,
      racetrackName: tracks.get(day.racetrackId) ?? day.racetrackId,
      terminalId: day.terminalId,
      soldCents: day.soldCents,
      cancelledCents: day.cancelledCents,
      paidCents: day.paidCents,
    });
  }
  for (const line of extra?.(date) ?? []) {
    machine.push({ ...line });
  }
  // A shift sees only its terminal. Old rows with no terminal belong to the whole day.
  const seen = scope.terminalId ? machine.filter((line) => line.terminalId === scope.terminalId) : machine;
  let soldCents = 0;
  let cancelledCents = 0;
  let paidCents = 0;
  for (const line of seen) {
    soldCents += line.soldCents;
    cancelledCents += line.cancelledCents;
    paidCents += line.paidCents;
  }

  const collections: CashPersonLine[] = [];
  const debts: CashPersonLine[] = [];
  if (scope.withAccounts) {
    const nameOf = (bettorId: string) => snapshot.bettors?.find((bettor) => bettor.id === bettorId)?.name ?? "Apostador";
    for (const payment of snapshot.bettorPayments ?? []) {
      if (payment.agencyId !== snapshot.agencyId || payment.date !== date) {
        continue;
      }
      collections.push({ id: payment.id, bettorId: payment.bettorId, name: nameOf(payment.bettorId), cents: payment.amountCents, kind: "payment" });
    }
    // A winning ticket is paid by the machine (Pago máquina), but the money stays in
    // the drawer against the bettor's debt: it comes back here, as a collection.
    for (const play of snapshot.bettorPlays ?? []) {
      if (play.agencyId !== snapshot.agencyId || play.date !== date) {
        continue;
      }
      const won = bettorPlayAmounts(play).payoutCents;
      if (won <= 0) {
        continue;
      }
      collections.push({ id: `${play.id}-won`, bettorId: play.bettorId, name: nameOf(play.bettorId), cents: won, kind: "won" });
    }
    for (const play of snapshot.bettorPlays ?? []) {
      if (play.agencyId !== snapshot.agencyId || play.date !== date) {
        continue;
      }
      const stake = bettorPlayAmounts(play).stakeCents;
      if (stake === 0) {
        continue;
      }
      debts.push({ id: play.id, bettorId: play.bettorId, name: nameOf(play.bettorId), cents: stake, kind: "debt" });
    }
  }

  return { soldCents, cancelledCents, paidCents, collections, debts, machine: seen };
}

type ManualDay = Pick<
  CashDay,
  | "openingCents"
  | "commissionCents"
  | "otherSalesCents"
  | "salesTaxCents"
  | "otherPaymentsCents"
  | "bankOutCents"
  | "personalWithdrawalCents"
  | "countedCents"
  | "incomes"
  | "expenses"
>;

function blankManual(openingCents: Cents): ManualDay {
  return {
    openingCents,
    commissionCents: 0,
    otherSalesCents: 0,
    salesTaxCents: 0,
    otherPaymentsCents: 0,
    bankOutCents: 0,
    personalWithdrawalCents: 0,
    incomes: [],
    expenses: [],
  };
}

function withDraft(stored: ManualDay, draft: CashDayDraft | undefined): ManualDay {
  if (!draft) {
    return stored;
  }
  return {
    openingCents: draft.openingCents,
    commissionCents: draft.commissionCents,
    otherSalesCents: draft.otherSalesCents,
    salesTaxCents: draft.salesTaxCents,
    otherPaymentsCents: draft.otherPaymentsCents,
    bankOutCents: draft.bankOutCents,
    personalWithdrawalCents: draft.personalWithdrawalCents,
    ...(draft.countedCents === null ? {} : { countedCents: draft.countedCents }),
    incomes: [...draft.incomes],
    expenses: [...draft.expenses],
  };
}

type Sheet = { plus: CashLine[]; minus: CashLine[]; plusCents: Cents; minusCents: Cents; totalCents: Cents };

function sheet(day: ManualDay, auto: Automatic, manualSource: CashSource = ""): Sheet {
  const expense = day.expenses.reduce((total, item) => total + item.amountCents, 0);
  const collected = auto.collections.reduce((total, item) => total + item.cents, 0);
  const owed = auto.debts.reduce((total, item) => total + item.cents, 0);
  const plus: CashLine[] = [
    { key: "opening", label: "Inicio de caja", cents: day.openingCents, source: manualSource },
    { key: "sold", label: "Ventas máquina", cents: auto.soldCents, source: "de Carga" },
    { key: "commission", label: "Comisión", cents: day.commissionCents, source: manualSource },
    { key: "other-sales", label: "Otras ventas", cents: day.otherSalesCents, source: manualSource },
    { key: "collections", label: "Cobro de deudas", cents: collected, source: "de Cuentas" },
    { key: "bank-in", label: "Ing. banco", cents: sumKind(day.incomes, "bank"), source: "de Efectivo que entró" },
    { key: "partner-in", label: "Ing. personal", cents: sumKind(day.incomes, "partner"), source: "de Efectivo que entró" },
    { key: "other-in", label: "Otros ingresos", cents: sumKind(day.incomes, "other"), source: "de Efectivo que entró" },
  ];
  const minus: CashLine[] = [
    { key: "paid", label: "Pago máquina", cents: auto.paidCents, source: "de Carga" },
    { key: "cancelled", label: "Cancelados", cents: auto.cancelledCents, source: "de Carga" },
    { key: "sales-tax", label: "Imp. de ventas", cents: day.salesTaxCents, source: manualSource },
    { key: "other-payments", label: "Pago varios", cents: day.otherPaymentsCents, source: manualSource },
    { key: "expenses", label: "Gastos varios", cents: expense, source: "de Gastos de la caja" },
    { key: "debts", label: "Deudas del día", cents: owed, source: "de Cuentas" },
    { key: "bank-out", label: "Banco", cents: day.bankOutCents, source: manualSource },
    { key: "withdrawal", label: "Retiro personal", cents: day.personalWithdrawalCents, source: manualSource },
  ];
  const plusCents = plus.reduce((total, line) => total + line.cents, 0);
  const minusCents = minus.reduce((total, line) => total + line.cents, 0);
  return { plus, minus, plusCents, minusCents, totalCents: plusCents - minusCents };
}

function ofAgency(snapshot: LedgerSnapshot): CashDay[] {
  return (snapshot.cashDays ?? []).filter((day) => day.agencyId === snapshot.agencyId);
}

/** The saved cash of a date: of one shift, or of the whole day without a terminal. */
export function findCashDay(snapshot: LedgerSnapshot, date: string, terminalId?: TerminalId): CashDay | undefined {
  return ofAgency(snapshot).find((day) => day.date === date && (day.terminalId ?? undefined) === terminalId);
}

function shiftCashDays(snapshot: LedgerSnapshot, date: string): CashDay[] {
  return ofAgency(snapshot).filter((day) => day.date === date && day.terminalId !== undefined);
}

function sortTerminals(ids: Iterable<TerminalId>): TerminalId[] {
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right));
}

/** The shifts of a date: the terminals with Carga that day, or with a shift close. */
export function cashShifts(snapshot: LedgerSnapshot, date: string, extra?: ExtraMachine): TerminalId[] {
  const machine = automatic(snapshot, date, extra, { withAccounts: false }).machine;
  const ids: TerminalId[] = [];
  for (const line of machine) {
    if (line.terminalId) {
      ids.push(line.terminalId);
    }
  }
  for (const day of shiftCashDays(snapshot, date)) {
    if (day.terminalId) {
      ids.push(day.terminalId);
    }
  }
  return sortTerminals(ids);
}

/** The terminals the agency uses on any date. With two or more, the Caja closes by shift. */
export function cashTerminals(snapshot: LedgerSnapshot, extraTerminals: readonly TerminalId[] = []): TerminalId[] {
  const ids: TerminalId[] = [...extraTerminals];
  for (const day of snapshot.days) {
    if (day.agencyId === snapshot.agencyId && day.terminalId) {
      ids.push(day.terminalId);
    }
  }
  for (const day of ofAgency(snapshot)) {
    if (day.terminalId) {
      ids.push(day.terminalId);
    }
  }
  return sortTerminals(ids);
}

type Suggestion = { cents: Cents; from: TerminalId | "previous-day" };

/** The total a shift closes with. The drawer passes from shift to shift. */
function shiftTotal(snapshot: LedgerSnapshot, date: string, terminalId: TerminalId, shifts: readonly TerminalId[], extra?: ExtraMachine): Cents {
  const saved = findCashDay(snapshot, date, terminalId);
  const manual = saved ?? blankManual(shiftSuggestion(snapshot, date, terminalId, shifts, extra)?.cents ?? 0);
  const auto = automatic(snapshot, date, extra, { terminalId, withAccounts: terminalId === shifts.at(-1) });
  return sheet(manual, auto).totalCents;
}

function shiftSuggestion(
  snapshot: LedgerSnapshot,
  date: string,
  terminalId: TerminalId,
  shifts: readonly TerminalId[],
  extra?: ExtraMachine,
): Suggestion | null {
  const before = shifts.filter((id) => id.localeCompare(terminalId) < 0).at(-1);
  if (before) {
    return { cents: shiftTotal(snapshot, date, before, shifts, extra), from: before };
  }
  const previous = suggestedOpeningCents(snapshot, date, extra);
  return previous === null ? null : { cents: previous, from: "previous-day" };
}

type SumParts = {
  manual: ManualDay;
  byShift: Record<string, CashShiftAmount[]>;
};

const manualKeys: { key: string; field: keyof Omit<ManualDay, "countedCents" | "incomes" | "expenses" | "openingCents"> }[] = [
  { key: "commission", field: "commissionCents" },
  { key: "other-sales", field: "otherSalesCents" },
  { key: "sales-tax", field: "salesTaxCents" },
  { key: "other-payments", field: "otherPaymentsCents" },
  { key: "bank-out", field: "bankOutCents" },
  { key: "withdrawal", field: "personalWithdrawalCents" },
];

/** The whole day of a date closed by shift: the first shift's opening, and everything the shifts typed. */
function sumOfShifts(snapshot: LedgerSnapshot, date: string, shifts: readonly TerminalId[], extra?: ExtraMachine): SumParts {
  const saved = shiftCashDays(snapshot, date).sort((left, right) => (left.terminalId ?? "").localeCompare(right.terminalId ?? ""));
  const first = shifts[0];
  const last = shifts.at(-1);
  const firstSaved = first ? findCashDay(snapshot, date, first) : undefined;
  const openingCents = firstSaved?.openingCents ?? (first ? shiftSuggestion(snapshot, date, first, shifts, extra)?.cents ?? 0 : 0);
  const manual: ManualDay = { ...blankManual(openingCents), incomes: [], expenses: [] };
  const byShift: Record<string, CashShiftAmount[]> = {};
  if (first) {
    byShift.opening = [{ terminalId: first, cents: openingCents }];
  }
  for (const { key, field } of manualKeys) {
    byShift[key] = [];
    for (const day of saved) {
      manual[field] += day[field];
      if (day.terminalId && day[field] !== 0) {
        byShift[key].push({ terminalId: day.terminalId, cents: day[field] });
      }
    }
  }
  manual.incomes = saved.flatMap((day) => day.incomes);
  manual.expenses = saved.flatMap((day) => day.expenses);
  const lastSaved = last ? findCashDay(snapshot, date, last) : undefined;
  if (lastSaved?.countedCents !== undefined) {
    manual.countedCents = lastSaved.countedCents;
  }
  return { manual, byShift };
}

/** What a date closed with: the whole day, added up from its shifts when it closed by shift. */
function closingTotal(snapshot: LedgerSnapshot, date: string, extra?: ExtraMachine): Cents | null {
  if (shiftCashDays(snapshot, date).length > 0) {
    const shifts = cashShifts(snapshot, date, extra);
    return sheet(sumOfShifts(snapshot, date, shifts, extra).manual, automatic(snapshot, date, extra, wholeDay)).totalCents;
  }
  const day = findCashDay(snapshot, date);
  return day ? sheet(day, automatic(snapshot, date, extra, wholeDay)).totalCents : null;
}

export function cashDayTotal(snapshot: LedgerSnapshot, day: CashDay, extra?: ExtraMachine): Cents {
  if (day.terminalId) {
    return shiftTotal(snapshot, day.date, day.terminalId, cashShifts(snapshot, day.date, extra), extra);
  }
  return sheet(day, automatic(snapshot, day.date, extra, wholeDay)).totalCents;
}

/** The opening the first cash of a date proposes: what the last date with a cash closed with. */
export function suggestedOpeningCents(snapshot: LedgerSnapshot, date: string, extra?: ExtraMachine): Cents | null {
  const earlier = ofAgency(snapshot)
    .filter((day) => day.date < date)
    .sort((left, right) => right.date.localeCompare(left.date));
  const previous = earlier[0];
  if (!previous) {
    return null;
  }
  return closingTotal(snapshot, previous.date, extra);
}

export function summarizeCashDay(
  snapshot: LedgerSnapshot,
  date: string,
  draft?: CashDayDraft,
  extra?: ExtraMachine,
  terminalId?: TerminalId,
): CashSummary {
  const dataShifts = cashShifts(snapshot, date, extra);
  const wholeDayCash = findCashDay(snapshot, date);
  let manual: ManualDay;
  let auto: Automatic;
  let saved: boolean;
  let suggestion: Suggestion | null;
  let locked: CashLock | null = null;
  let byShift: Record<string, CashShiftAmount[]> = {};
  let shifts = dataShifts;
  let accountsTerminalId: TerminalId | undefined;
  let manualSource: CashSource = "";

  if (terminalId) {
    // The shift being typed counts as a shift, so it shows what it will close with.
    shifts = sortTerminals([...dataShifts, terminalId]);
    accountsTerminalId = shifts.at(-1);
    const stored = findCashDay(snapshot, date, terminalId);
    suggestion = shiftSuggestion(snapshot, date, terminalId, shifts, extra);
    locked = wholeDayCash ? "day-closed" : null;
    const base = stored ?? blankManual(suggestion?.cents ?? 0);
    manual = locked ? base : withDraft(base, draft);
    auto = automatic(snapshot, date, extra, { terminalId, withAccounts: terminalId === accountsTerminalId });
    saved = Boolean(stored);
  } else if (shiftCashDays(snapshot, date).length > 0) {
    const parts = sumOfShifts(snapshot, date, dataShifts, extra);
    manual = parts.manual;
    byShift = parts.byShift;
    manualSource = "de los turnos";
    locked = "sum";
    suggestion = dataShifts[0] ? shiftSuggestion(snapshot, date, dataShifts[0], dataShifts, extra) : null;
    auto = automatic(snapshot, date, extra, wholeDay);
    saved = true;
  } else {
    const previous = suggestedOpeningCents(snapshot, date, extra);
    suggestion = previous === null ? null : { cents: previous, from: "previous-day" };
    manual = withDraft(wholeDayCash ?? blankManual(previous ?? 0), draft);
    auto = automatic(snapshot, date, extra, wholeDay);
    saved = Boolean(wholeDayCash);
  }

  const { plus, minus, plusCents, minusCents, totalCents } = sheet(manual, auto, manualSource);
  const countedCents = draft && !locked ? draft.countedCents : (manual.countedCents ?? null);
  return {
    date,
    ...(terminalId ? { terminalId } : {}),
    saved,
    plus,
    minus,
    plusCents,
    minusCents,
    totalCents,
    countedCents,
    differenceCents: countedCents === null ? null : countedCents - totalCents,
    suggestedOpeningCents: suggestion?.cents ?? null,
    suggestedFrom: suggestion?.from ?? null,
    openingCents: manual.openingCents,
    incomes: [...manual.incomes],
    incomeTotalCents: manual.incomes.reduce((total, income) => total + income.amountCents, 0),
    expenses: [...manual.expenses],
    collections: auto.collections,
    debts: auto.debts,
    machine: auto.machine,
    shifts,
    ...(accountsTerminalId ? { accountsTerminalId } : {}),
    locked,
    byShift,
  };
}
