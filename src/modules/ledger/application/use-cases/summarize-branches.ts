import type { AgencyMode } from "../../domain/features";
import type { LotterySnapshot } from "../../domain/lottery";
import type { Cents } from "../../domain/money";
import type { LedgerSnapshot } from "../../domain/types";
import { combineAgencyMonth, summarizeLotteryMonth, type BusinessMonth } from "./lottery-summary";
import { summarizeMonth } from "./summarize-month";

/** One agency of a group, as its owner reads it: both books, if it has them. */
export type BranchBook = {
  agencyId: string;
  name: string;
  mode: AgencyMode;
  /** Null when the book could not be read. */
  racing: LedgerSnapshot | null;
  /** Null without lottery, or before the owner turned it on. */
  lottery: LotterySnapshot | null;
};

export type BranchMonth = {
  agencyId: string;
  name: string;
  mode: AgencyMode;
  /** The book could not be read: the row shows it, the total leaves it out. */
  failed: boolean;
  earningsCents: Cents;
  agencyExpenseCents: Cents;
  partnerWithdrawalCents: Cents;
  balanceCents: Cents;
};

export type BranchesMonth = {
  month: string;
  rows: BranchMonth[];
  total: BusinessMonth;
  /** How many agencies could not be read and are not in the total. */
  failedCount: number;
};

const zero: BusinessMonth = { earningsCents: 0, agencyExpenseCents: 0, partnerWithdrawalCents: 0, balanceCents: 0 };

/** The month of one agency, the same one its Resultado shows. */
function agencyMonth(book: BranchBook, month: string): BusinessMonth | null {
  if (!book.racing) {
    return null;
  }
  const racing = summarizeMonth(book.racing, month);
  if (book.mode !== "racing" && book.lottery) {
    const both = combineAgencyMonth(racing, summarizeLotteryMonth(book.lottery, month));
    return book.mode === "lottery" ? both.lottery : both.total;
  }
  if (book.mode === "lottery") {
    // Lottery that is not on yet: nothing sold, nothing spent.
    return zero;
  }
  return {
    earningsCents: racing.billingCents,
    agencyExpenseCents: racing.agencyExpenseCents,
    partnerWithdrawalCents: racing.partnerWithdrawalCents,
    balanceCents: racing.balanceCents,
  };
}

/** Mis sucursales: each agency of the group in the month, and the group added up. */
export function summarizeBranches(books: readonly BranchBook[], month: string): BranchesMonth {
  const rows: BranchMonth[] = [];
  const total: BusinessMonth = { ...zero };
  let failedCount = 0;
  for (const book of books) {
    const result = agencyMonth(book, month);
    if (!result) {
      failedCount += 1;
      rows.push({ agencyId: book.agencyId, name: book.name, mode: book.mode, failed: true, ...zero });
      continue;
    }
    total.earningsCents += result.earningsCents;
    total.agencyExpenseCents += result.agencyExpenseCents;
    total.partnerWithdrawalCents += result.partnerWithdrawalCents;
    total.balanceCents += result.balanceCents;
    rows.push({ agencyId: book.agencyId, name: book.name, mode: book.mode, failed: false, ...result });
  }
  return { month, rows, total, failedCount };
}
