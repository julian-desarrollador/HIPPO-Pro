import { createContext, useContext, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";

import { canManageExpenseCategories, canViewAgencyBalances, canViewPartnerWithdrawals } from "../../domain/access";
import { LedgerError } from "../../domain/errors";
import type { AgencyMode, AgencyService } from "../../domain/features";
import type { TerminalServiceSet } from "../../domain/terminal-services";
import { listExpenseCategories, type ExpenseCategory } from "../../domain/expense-categories";
import { listRacetracks, type RacetrackRule } from "../../domain/racetracks";
import type { CashDay, DailySale, Expense, HippodromeDeposit, ScheduleDay, StaffMember, ViewerRole } from "../../domain/types";
import { buildMonthReport } from "../../application/use-cases/build-month-report";
import {
  addBettor as saveBettor,
  removeBettor as deleteBettor,
  updateBettor as saveUpdatedBettor,
  type AddBettorInput,
  type UpdateBettorInput,
} from "../../application/use-cases/manage-bettors";
import {
  addExpenseCategory as saveExpenseCategory,
  removeExpenseCategory as deleteExpenseCategory,
  updateExpenseCategory as saveUpdatedExpenseCategory,
  type AddExpenseCategoryInput,
  type UpdateExpenseCategoryInput,
} from "../../application/use-cases/manage-expense-categories";
import {
  postponeStartingBalances,
  racingStartingStep,
  startRacingBook,
  type StartingBalancesStep,
  type StartingRacetrackInput,
} from "../../application/use-cases/start-book";
import { monthStartBalances, setMonthOpening as writeMonthOpening, type MonthStart } from "../../application/use-cases/month-opening";
import { addRacetrack as saveRacetrack, removeRacetrack as deleteRacetrack, updateRacetrack as saveUpdatedRacetrack, type AddRacetrackInput, type UpdateRacetrackInput } from "../../application/use-cases/manage-racetracks";
import {
  recordBettorPayment as saveBettorPayment,
  recordBettorPlay as saveBettorPlay,
  updateBettorPayment as saveUpdatedBettorPayment,
  updateBettorPlay as saveUpdatedBettorPlay,
  type RecordBettorPaymentInput,
  type RecordBettorPlayInput,
  type UpdateBettorPaymentInput,
  type UpdateBettorPlayInput,
} from "../../application/use-cases/mutate-bettor-ledger";
import { addStaffMember as saveStaff, removeStaffMember as deleteStaff, type AddStaffInput } from "../../application/use-cases/manage-staff";
import { removeCashDay as deleteCashDay, saveCashDay as storeCashDay, type SaveCashDayInput } from "../../application/use-cases/save-cash-day";
import { removeScheduleDay as deleteScheduleDay, saveScheduleDay as storeScheduleDay, type SaveScheduleDayInput } from "../../application/use-cases/save-schedule-day";
import { recordDay as saveDay, type RecordDayInput } from "../../application/use-cases/record-day";
import { setTerminalServices as saveTerminalServices } from "../../application/use-cases/set-terminal-services";
import {
  recordDeposit as saveDeposit,
  type RecordDepositInput,
} from "../../application/use-cases/record-deposit";
import {
  recordExpense as saveExpense,
  type RecordExpenseInput,
} from "../../application/use-cases/record-expense";
import { removeBettorPayment as deleteBettorPayment, removeBettorPlay as deleteBettorPlay, removeDay as deleteDay, removeDeposit as deleteDeposit, removeExpense as deleteExpense } from "../../application/use-cases/remove-entry";
import { updateDay as saveUpdatedDay, type UpdateDayInput } from "../../application/use-cases/update-day";
import { updateDeposit as saveUpdatedDeposit, type UpdateDepositInput } from "../../application/use-cases/update-deposit";
import { updateExpense as saveUpdatedExpense, type UpdateExpenseInput } from "../../application/use-cases/update-expense";
import { listBettorAccounts, summarizeBettorTotals, type BettorAccount, type BettorTotals } from "../../application/use-cases/summarize-bettors";
import { listSettledDays, summarizeMonth, type MonthSummary, type SettledDay } from "../../application/use-cases/summarize-month";
import { withAuditEntry, withRestoreAudit } from "../../application/use-cases/describe-ledger-change";
import { ledgerSync } from "../outbound/agency-ledger";
import { PREVIEW_AGENCY_NAME } from "../outbound/august-2026-seed";
import { createInMemoryLedgerRepository } from "../outbound/in-memory-ledger-repository";
import { createLocalStorageLedgerRepository } from "../outbound/local-storage-ledger-repository";
import type { LedgerRepository } from "../../application/ports/ledger-repository";
import type { LedgerSnapshot } from "../../domain/types";

/**
 * An administrator account that owns the open agency can live the app as an
 * operator, and come back. Only what the screen shows changes: the account,
 * its permissions and its books stay the same.
 */
export type RoleView = {
  /** The role the screen shows now. */
  viewing: ViewerRole;
  toggle: () => void;
};

/** An agency the signed-in account is in. */
export type AgencyChoice = {
  agencyId: string;
  name: string;
  mode: AgencyMode;
  role: ViewerRole;
  /** A branch: the main agency of its group (branches.sql). */
  branchOf?: string;
  /** Opened with full access, not as a member of it. */
  viaFullAccess?: boolean;
  /** A private test agency of this account, such as HippoPro Soporte. Its branches are tests too. */
  test?: boolean;
};

type LedgerContextValue = {
  role: ViewerRole;
  displayName: string;
  agencyName: string;
  agencyMode: AgencyMode;
  userId: string;
  canInviteOwners: boolean;
  canCreateAgencies: boolean;
  /** Sees the Papelera: restores removed agencies or deletes them for good. */
  canManageTrash: boolean;
  /** Works as owner in every real agency (full-access.sql). */
  canAccessAll: boolean;
  /** The email of the signed-in account. Empty without a session. */
  userEmail: string;
  /** Mi cuenta: checks the current password and saves the new one. Null without a session. */
  changePassword: ((current: string, next: string) => Promise<string | null>) | null;
  /** Every agency of this account. Two or more: the name menu offers to switch. */
  agencies: readonly AgencyChoice[];
  /** Opens another agency of this account. Null without a session. */
  switchAgency: ((agencyId: string) => void) | null;
  sessionAgencyId: string;
  setRole: (role: ViewerRole) => void;
  /** ★ Ver como operador. Null for anyone who is not an administrator owning this agency. */
  roleView: RoleView | null;
  persistence: "browser" | "agency";
  readOnly: boolean;
  personalVisit: boolean;
  leaveVisit: () => void;
  signOut: (() => void) | null;
  canViewBalances: boolean;
  viewMonth: string;
  setViewMonth: (month: string) => void;
  snapshot: LedgerSnapshot;
  racetracks: readonly RacetrackRule[];
  expenseCategories: readonly ExpenseCategory[];
  bettorAccounts: readonly BettorAccount[];
  bettorTotals: BettorTotals;
  summary: MonthSummary;
  days: SettledDay[];
  reportText: string;
  recordDay: (input: RecordDayInput) => Promise<DailySale>;
  recordDeposit: (input: RecordDepositInput) => Promise<HippodromeDeposit>;
  recordExpense: (input: RecordExpenseInput) => Promise<Expense>;
  updateDay: (input: UpdateDayInput) => Promise<void>;
  updateDeposit: (input: UpdateDepositInput) => Promise<void>;
  updateExpense: (input: UpdateExpenseInput) => Promise<void>;
  removeDay: (id: string) => Promise<void>;
  removeDeposit: (id: string) => Promise<void>;
  removeExpense: (id: string) => Promise<void>;
  addRacetrack: (input: AddRacetrackInput) => Promise<void>;
  updateRacetrack: (input: UpdateRacetrackInput) => Promise<void>;
  removeRacetrack: (id: string) => Promise<void>;
  /** Only the owner answers the welcome. Operators and read-only visits get null. */
  startingStep: StartingBalancesStep;
  startBook: (racetracks: readonly StartingRacetrackInput[], startMonth: string) => Promise<void>;
  postponeStartingBalances: () => Promise<void>;
  /** Balance with each racetrack on the 1st of the month being viewed. */
  monthStart: MonthStart;
  /** Today's year and month. */
  currentMonth: string;
  /** null goes back to the carried balance. */
  setMonthOpening: (month: string, balances: readonly { racetrackId: string; amountCents: number | null }[]) => Promise<void>;
  addExpenseCategory: (input: AddExpenseCategoryInput) => Promise<void>;
  updateExpenseCategory: (input: UpdateExpenseCategoryInput) => Promise<void>;
  removeExpenseCategory: (id: string) => Promise<void>;
  addBettor: (input: AddBettorInput) => Promise<void>;
  updateBettor: (input: UpdateBettorInput) => Promise<void>;
  removeBettor: (id: string) => Promise<void>;
  recordBettorPlay: (input: RecordBettorPlayInput) => Promise<void>;
  updateBettorPlay: (input: UpdateBettorPlayInput) => Promise<void>;
  removeBettorPlay: (id: string) => Promise<void>;
  recordBettorPayment: (input: RecordBettorPaymentInput) => Promise<void>;
  updateBettorPayment: (input: UpdateBettorPaymentInput) => Promise<void>;
  removeBettorPayment: (id: string) => Promise<void>;
  saveCashDay: (input: SaveCashDayInput) => Promise<CashDay>;
  removeCashDay: (id: string) => Promise<void>;
  saveScheduleDay: (input: SaveScheduleDayInput) => Promise<ScheduleDay>;
  removeScheduleDay: (id: string) => Promise<void>;
  addStaffMember: (input: AddStaffInput) => Promise<StaffMember>;
  removeStaffMember: (id: string) => Promise<void>;
  setTerminalServices: (input: TerminalServiceSet) => Promise<void>;
  addService: ((service: AgencyService) => Promise<void>) | null;
  removeService: ((service: AgencyService) => Promise<void>) | null;
  reset: () => Promise<void>;
};

function createAppLedgerRepository(): LedgerRepository {
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      return createInMemoryLedgerRepository();
    }
    return createLocalStorageLedgerRepository(storage);
  } catch {
    return createInMemoryLedgerRepository();
  }
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

type RacingCommit = (action: (repository: LedgerRepository) => void) => Promise<void>;

const RacingCommitContext = createContext<MutableRefObject<RacingCommit> | null>(null);

/** Runs a write on the racing book, with the same audit and sync as the other actions. */
export function useRacingCommit(): RacingCommit {
  const ref = useContext(RacingCommitContext);
  if (!ref) {
    throw new Error("useRacingCommit debe usarse dentro de LedgerProvider");
  }
  return (action) => ref.current(action);
}

export function useAgencyMode(): AgencyMode | null {
  return useContext(LedgerContext)?.agencyMode ?? null;
}

/** Month shown on entry: the device's local month, not the seed month. */
function currentYearMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

const NO_AGENCIES: readonly AgencyChoice[] = [];

export function LedgerProvider({
  children,
  repository: externalRepository,
  role: lockedRole,
  displayName = "",
  agencyName = PREVIEW_AGENCY_NAME,
  agencyMode = "racing",
  userId = "",
  canInviteOwners = false,
  canCreateAgencies = false,
  canManageTrash = false,
  agencies = NO_AGENCIES,
  switchAgency = null,
  canAccessAll = false,
  userEmail = "",
  changePassword = null,
  sessionAgencyId = "",
  persistence = "browser",
  readOnly = false,
  personalVisit = false,
  leaveVisit = () => {},
  signOut = null,
  addService = null,
  removeService = null,
  roleView = null,
}: {
  children: ReactNode;
  repository?: LedgerRepository;
  role?: ViewerRole;
  displayName?: string;
  agencyName?: string;
  agencyMode?: AgencyMode;
  userId?: string;
  canInviteOwners?: boolean;
  canCreateAgencies?: boolean;
  canManageTrash?: boolean;
  agencies?: readonly AgencyChoice[];
  switchAgency?: ((agencyId: string) => void) | null;
  canAccessAll?: boolean;
  userEmail?: string;
  changePassword?: ((current: string, next: string) => Promise<string | null>) | null;
  sessionAgencyId?: string;
  persistence?: "browser" | "agency";
  readOnly?: boolean;
  personalVisit?: boolean;
  leaveVisit?: () => void;
  signOut?: (() => void) | null;
  addService?: ((service: AgencyService) => Promise<void>) | null;
  removeService?: ((service: AgencyService) => Promise<void>) | null;
  roleView?: RoleView | null;
}) {
  const fallback = useRef<LedgerRepository | null>(null);
  if (!externalRepository && fallback.current === null) {
    fallback.current = createAppLedgerRepository();
  }
  const repository = externalRepository ?? fallback.current!;
  const [version, setVersion] = useState(0);
  const [previewRole, setPreviewRole] = useState<ViewerRole>("owner");
  const [chosenMonth, setChosenMonth] = useState<string | null>(currentYearMonth);
  const role = lockedRole ?? previewRole;
  const racingCommitRef = useRef<RacingCommit>(async () => {});

  const value = useMemo<LedgerContextValue>(() => {
    const snapshot = repository.load();
    const viewMonth = chosenMonth ?? snapshot.month;
    const summary = summarizeMonth(snapshot, viewMonth);
    const bettorAccounts = listBettorAccounts(snapshot);

    function publish(action: () => void, restore = false): Promise<void> {
      if (readOnly) {
        return Promise.resolve();
      }
      return (async () => {
        const before = repository.load();
        action();
        const after = repository.load();
        const at = new Date().toISOString();
        const actorName = displayName.trim();
        const next = restore
          ? withRestoreAudit(after, role, at, actorName)
          : withAuditEntry(before, after, role, at, actorName);
        if (next !== after) {
          repository.save(next);
        }
        try {
          await ledgerSync(repository);
        } catch (error) {
          setVersion((current) => current + 1);
          throw error;
        }
        setVersion((current) => current + 1);
      })();
    }

    racingCommitRef.current = (action) => publish(() => action(repository));

    return {
      role,
      displayName,
      agencyName,
      agencyMode,
      userId,
      canInviteOwners,
      canCreateAgencies,
      canManageTrash,
      agencies,
      switchAgency,
      canAccessAll,
      userEmail,
      changePassword,
      sessionAgencyId,
      setRole: (next) => {
        if (!lockedRole) {
          setPreviewRole(next);
        }
      },
      roleView,
      persistence,
      readOnly,
      personalVisit,
      leaveVisit,
      signOut,
      canViewBalances: canViewAgencyBalances(role),
      viewMonth,
      setViewMonth: setChosenMonth,
      snapshot,
      racetracks: listRacetracks(snapshot),
      expenseCategories: listExpenseCategories(snapshot),
      bettorAccounts,
      bettorTotals: summarizeBettorTotals(bettorAccounts),
      summary,
      days: listSettledDays(snapshot, viewMonth),
      reportText: buildMonthReport(summary, agencyName),
      recordDay: async (input) => {
        let created: DailySale | null = null;
        await publish(() => {
          created = saveDay(repository, input);
        });
        if (!created) {
          throw new Error("El día no quedó guardado.");
        }
        return created;
      },
      recordDeposit: async (input) => {
        let created: HippodromeDeposit | null = null;
        await publish(() => {
          created = saveDeposit(repository, input);
        });
        if (!created) {
          throw new Error("El depósito no quedó guardado.");
        }
        return created;
      },
      recordExpense: async (input) => {
        let created: Expense | null = null;
        await publish(() => {
          created = saveExpense(repository, input);
        });
        if (!created) {
          throw new Error("El gasto no quedó guardado.");
        }
        return created;
      },
      updateDay: (input) => publish(() => saveUpdatedDay(repository, input)),
      updateDeposit: (input) => publish(() => saveUpdatedDeposit(repository, input)),
      updateExpense: (input) => publish(() => saveUpdatedExpense(repository, input)),
      removeDay: (id) => publish(() => deleteDay(repository, id)),
      removeDeposit: (id) => publish(() => deleteDeposit(repository, id)),
      removeExpense: (id) => publish(() => deleteExpense(repository, id)),
      addRacetrack: (input) => publish(() => saveRacetrack(repository, input)),
      updateRacetrack: (input) => publish(() => saveUpdatedRacetrack(repository, input)),
      removeRacetrack: (id) => publish(() => deleteRacetrack(repository, id)),
      startingStep: canViewAgencyBalances(role) && !readOnly ? racingStartingStep(snapshot) : null,
      startBook: (racetracks, startMonth) =>
        publish(() => startRacingBook(repository, { racetracks, startMonth, at: new Date().toISOString() })),
      postponeStartingBalances: () => publish(() => postponeStartingBalances(repository, new Date().toISOString())),
      monthStart: monthStartBalances(snapshot, viewMonth),
      currentMonth: currentYearMonth(),
      setMonthOpening: (month, balances) =>
        publish(() => writeMonthOpening(repository, { role, month, currentMonth: currentYearMonth(), balances })),
      // Only an owner can make a category owner-only. An operator's is always public.
      addExpenseCategory: (input) =>
        publish(() => saveExpenseCategory(repository, canViewPartnerWithdrawals(role) ? input : { ...input, kind: "agency" })),
      updateExpenseCategory: (input) =>
        publish(() => {
          if (!canManageExpenseCategories(role)) {
            throw new LedgerError("category-owner-only");
          }
          saveUpdatedExpenseCategory(repository, input);
        }),
      removeExpenseCategory: (id) =>
        publish(() => {
          if (!canManageExpenseCategories(role)) {
            throw new LedgerError("category-owner-only");
          }
          deleteExpenseCategory(repository, id);
        }),
      addBettor: (input) => publish(() => saveBettor(repository, input)),
      updateBettor: (input) => publish(() => saveUpdatedBettor(repository, input)),
      removeBettor: (id) => publish(() => deleteBettor(repository, id)),
      recordBettorPlay: (input) => publish(() => saveBettorPlay(repository, input)),
      updateBettorPlay: (input) => publish(() => saveUpdatedBettorPlay(repository, input)),
      removeBettorPlay: (id) => publish(() => deleteBettorPlay(repository, id)),
      recordBettorPayment: (input) => publish(() => saveBettorPayment(repository, input)),
      updateBettorPayment: (input) => publish(() => saveUpdatedBettorPayment(repository, input)),
      removeBettorPayment: (id) => publish(() => deleteBettorPayment(repository, id)),
      saveCashDay: async (input) => {
        let created: CashDay | null = null;
        await publish(() => {
          created = storeCashDay(repository, input);
        });
        if (!created) {
          throw new Error("La caja no quedó guardada.");
        }
        return created;
      },
      removeCashDay: (id) => publish(() => deleteCashDay(repository, id)),
      saveScheduleDay: async (input) => {
        let created: ScheduleDay | null = null;
        await publish(() => {
          created = storeScheduleDay(repository, input);
        });
        if (!created) {
          throw new Error("El día no quedó guardado.");
        }
        return created;
      },
      removeScheduleDay: (id) => publish(() => deleteScheduleDay(repository, id)),
      addStaffMember: async (input) => {
        let created: StaffMember | null = null;
        await publish(() => {
          created = saveStaff(repository, input);
        });
        if (!created) {
          throw new Error("La persona no quedó guardada.");
        }
        return created;
      },
      removeStaffMember: (id) => publish(() => deleteStaff(repository, id)),
      setTerminalServices: (input) => publish(() => saveTerminalServices(repository, input)),
      addService,
      removeService,
      reset: () => publish(() => repository.reset(), true),
    };
  }, [addService, agencyMode, agencyName, agencies, canAccessAll, canCreateAgencies, canInviteOwners, canManageTrash, changePassword, chosenMonth, switchAgency, userEmail, displayName, leaveVisit, lockedRole, persistence, personalVisit, readOnly, removeService, repository, role, roleView, sessionAgencyId, signOut, userId, version]);

  return (
    <RacingCommitContext.Provider value={racingCommitRef}>
      <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>
    </RacingCommitContext.Provider>
  );
}

export function useLedger(): LedgerContextValue {
  const value = useContext(LedgerContext);
  if (!value) {
    throw new Error("useLedger debe usarse dentro de LedgerProvider");
  }
  return value;
}
