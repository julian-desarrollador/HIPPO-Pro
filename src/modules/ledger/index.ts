export { canManageExpenseCategories, canViewAgencyBalances, canViewPartnerWithdrawals, visibleAuditEntries } from "./domain/access";
export { bettorHasMovements } from "./domain/bettor-account";
export { settleDay } from "./domain/calculations";
export type { DaySettlement } from "./domain/calculations";
export {
  EXPENSE_CATEGORIES,
  categoryGoesToResult,
  categoryHasExpenses,
  expenseCategoriesFor,
  expenseCategoryLabel,
  knownExpenseCategories,
  listExpenseCategories,
} from "./domain/expense-categories";
export { formatCents, formatSignedPercent } from "./domain/money";
export {
  DEFAULT_PROFIT_SHARE_BASIS_POINTS,
  DEFAULT_RETAINED_COMMISSION_BASIS_POINTS,
  RACETRACKS,
  commissionModeOf,
  currentCommissionBasisPoints,
  listRacetracks,
  racetrackHasMovements,
  racetrackRates,
} from "./domain/racetracks";
export type { CommissionMode, RacetrackRates } from "./domain/racetracks";
export type { ExpenseCategory } from "./domain/expense-categories";
export type { CashExpense, CashIncome, CashIncomeKind, RacetrackId, ScheduleDay, TerminalId, ViewerRole } from "./domain/types";
export type { CashLine, CashLock, CashPersonLine, CashShiftAmount, CashSummary } from "./application/use-cases/summarize-cash-day";
export {
  cashTerminals,
  findCashDay,
  incomeKindLabel,
  lotteryCashMachine,
  summarizeCashDay,
  type CashDayDraft,
  type ExtraMachine,
} from "./application/use-cases/summarize-cash-day";
export { buildScheduleReport, emptyScheduleReportMessage } from "./application/use-cases/build-schedule-report";
export { summarizeBranches, type BranchBook, type BranchMonth, type BranchesMonth } from "./application/use-cases/summarize-branches";
export { ledgerErrorMessage } from "./adapters/inbound/error-messages";
export { AppShell } from "./adapters/inbound/app-shell";
export { useAgencyVisit } from "./adapters/inbound/agency-visit";
export { LedgerProvider, useLedger, type AgencyChoice, type RoleView } from "./adapters/inbound/ledger-provider";
export { chooseImageFile } from "./adapters/inbound/choose-image-file";
export { useDayPhotos } from "./adapters/inbound/day-photo-context";
export { useDepositPhotos } from "./adapters/inbound/deposit-photo-context";
export { useCashPhotos } from "./adapters/inbound/cash-photo-context";
export { useExpensePhotos } from "./adapters/inbound/expense-photo-context";
export { dayPhotoProblem, type DayPhotoFile } from "./adapters/outbound/day-photos";
export {
  completeAmountInput,
  formatAmountInput,
  formatPercentInput,
  maskAmountInput,
  parseAmountToCents,
  parsePercentToBasisPoints,
  parseSignedPercentToBasisPoints,
  readAmount,
} from "./adapters/inbound/parse-amount";
export type { BettorAccount, BettorTotals } from "./application/use-cases/summarize-bettors";
export { findBettorAccount, shownBettorBalanceCents, summarizeBettorTotals } from "./application/use-cases/summarize-bettors";
export type { SettledDay } from "./application/use-cases/summarize-month";
export { racetrackOpeningCents } from "./application/use-cases/manage-racetracks";
export { sumStartingBalances } from "./application/use-cases/start-book";
export type { MonthStart, MonthStartLine } from "./application/use-cases/month-opening";
export type { StartingBalancesStep, StartingRacetrackInput } from "./application/use-cases/start-book";
export { totalAmounts, totalSettledDays } from "./application/use-cases/table-totals";
export { buildDayReport,emptyDayReportMessage } from "./application/use-cases/build-day-report";
export { HIPICA_GAME_ID, TERMINAL_IDS } from "./domain/lottery";
export type { LotteryDeposit, LotteryExpense, LotteryGame } from "./domain/lottery";
export type { LotteryAmount, LotteryDayPreview } from "./application/use-cases/lottery-sales";
export type { AgencyMonth, BusinessMonth, LotteryDayRow, LotteryMonthSummary } from "./application/use-cases/lottery-summary";
export type { AgencyAccount, AgencyProductLine } from "./application/use-cases/agency-account";
export type { AgencyDayPreview, AgencyDayRow, AgencyTrackAmount, RecordAgencyDayInput, UpdateAgencyDayInput } from "./application/use-cases/agency-day";
export type { AgencyMode, AgencyService } from "./domain/features";
export { agencyModeFrom, canAddService, homeHref, seesLottery, seesRacing, withService, withoutService } from "./domain/features";
export { removeAgencyService } from "./application/use-cases/remove-agency-service";
export { terminalServices } from "./domain/terminal-services";
export type { TerminalServiceSet } from "./domain/terminal-services";
export { useLottery, type LotteryStatus } from "./adapters/inbound/lottery-provider";
