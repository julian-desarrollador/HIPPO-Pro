import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

import { NewPasswordScreen, SessionNotice, SignInScreen } from "@/components/sign-in-screen";
import { AgencyAdminProvider, type OpenedAgency } from "@/modules/identity/agency-admin";
import { BranchAdminProvider } from "@/modules/identity/branch-admin";
import { membershipsFrom, personMarks, pickAgency, rememberedAgencyKey, withFullAccess, type Membership } from "@/modules/identity/memberships";
import { OperatorAdminProvider, readFunctionMessage } from "@/modules/identity/operator-admin";
import { ledgerErrorMessage } from "./error-messages";
import { addAgencyService } from "../../application/use-cases/add-agency-service";
import { removeAgencyService } from "../../application/use-cases/remove-agency-service";
import type { AgencyMode, AgencyService } from "../../domain/features";
import { agencyModeFrom } from "../../domain/features";
import type { ViewerRole } from "../../domain/types";
import { openAgencyLedger } from "../outbound/agency-ledger";
import { createInMemoryLedgerRepository } from "../outbound/in-memory-ledger-repository";
import { createInMemoryLotteryRepository } from "../outbound/in-memory-lottery-repository";
import { createLocalStorageLotteryRepository } from "../outbound/local-storage-lottery-repository";
import { openLotteryLedger } from "../outbound/lottery-ledger";
import type { LedgerRepository } from "../../application/ports/ledger-repository";
import type { LotteryRepository } from "../../application/ports/lottery-repository";
import type { LotterySnapshot } from "../../domain/lottery";
import { PREVIEW_AGENCY_ID, PREVIEW_AGENCY_NAME } from "../outbound/august-2026-seed";
import { createSupabaseLedgerRemote } from "../outbound/supabase-ledger-remote";
import { createSupabaseLotteryRemote } from "../outbound/supabase-lottery-remote";
import { browserSupabase } from "../outbound/supabase-browser";
import { readSupabaseConfig, type SupabaseConfig } from "../outbound/supabase-config";
import { AgencyVisitProvider } from "./agency-visit";
import { CashPhotoProvider } from "./cash-photo-context";
import { DayPhotoProvider } from "./day-photo-context";
import { DepositPhotoProvider } from "./deposit-photo-context";
import { ExpensePhotoProvider } from "./expense-photo-context";
import { LedgerProvider, type AgencyChoice } from "./ledger-provider";
import { LotteryProvider, type OpenLottery } from "./lottery-provider";

let browserLottery: LotteryRepository | null = null;

function openBrowserLottery(): Promise<LotteryRepository> {
  if (!browserLottery) {
    try {
      const storage = globalThis.localStorage;
      browserLottery = storage ? createLocalStorageLotteryRepository(storage) : createInMemoryLotteryRepository();
    } catch {
      browserLottery = createInMemoryLotteryRepository();
    }
  }
  return Promise.resolve(browserLottery);
}

type Phase =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "recovery" }
  | { status: "unassigned" }
  | { status: "removed" }
  | { status: "error" }
  | {
      status: "ready";
      role: ViewerRole;
      displayName: string;
      agencyName: string;
      agencyId: string;
      userId: string;
      canInviteOwners: boolean;
      canCreateAgencies: boolean;
      canManageTrash: boolean;
      canAccessAll: boolean;
      email: string;
      agencyMode: AgencyMode;
      /** Every agency this account is in, to switch from the name menu. */
      agencies: AgencyChoice[];
      repository: Awaited<ReturnType<typeof openAgencyLedger>>;
    };

function isChoosingPassword(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const here = `${window.location.hash}${window.location.search}`;
  return here.includes("type=recovery") || here.includes("type=invite");
}

function passwordStillPending(session: Session): boolean {
  const metadata: unknown = session.user.user_metadata;
  return Boolean(metadata && typeof metadata === "object" && "password_pending" in metadata && metadata.password_pending === true);
}

function clearPasswordLink(): void {
  if (typeof window === "undefined") {
    return;
  }
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.delete("type");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function signInProblem(message: string): string {
  if (/invalid login/i.test(message)) {
    return "El correo o la contraseña no son correctos.";
  }
  if (/email not confirmed/i.test(message)) {
    return "Falta confirmar el correo.";
  }
  return "No se pudo entrar. Revisá la conexión.";
}

function createAgencyClient(config: SupabaseConfig): SupabaseClient {
  return browserSupabase(config);
}

/** One row per agency the account is in (multi-agency.sql). Null when the read fails. */
async function loadMemberships(client: SupabaseClient, userId: string): Promise<Membership[] | null> {
  // "*" keeps sign-in working before agencies.sql adds can_create_agencies.
  const { data, error } = await client.from("profiles").select("*").eq("user_id", userId);
  if (error) {
    return null;
  }
  return membershipsFrom(data);
}

function readRememberedAgency(userId: string): string | null {
  try {
    return globalThis.localStorage?.getItem(rememberedAgencyKey(userId)) ?? null;
  } catch {
    return null;
  }
}

function rememberAgency(userId: string, agencyId: string): void {
  try {
    globalThis.localStorage?.setItem(rememberedAgencyKey(userId), agencyId);
  } catch {
    // Without storage the next sign-in opens the first agency.
  }
}

/** Every real agency that is not in the trash, for an account with full access. */
async function loadRealAgencies(
  client: SupabaseClient,
): Promise<{ agencyId: string; name: string; mode: AgencyMode; branchOf: string }[]> {
  // "*" keeps the read working before branches.sql adds branch_of.
  const { data, error } = await client
    .from("agencies")
    .select("*")
    .is("archived_at", null)
    .is("personal_user_id", null)
    .order("name");
  if (error || !Array.isArray(data)) {
    return [];
  }
  return data.flatMap((row: Record<string, unknown>) =>
    typeof row.agency_id === "string" && typeof row.name === "string" && row.name.trim()
      ? [{
          agencyId: row.agency_id,
          name: row.name.trim(),
          mode: agencyModeFrom(row.product_mode),
          branchOf: typeof row.branch_of === "string" ? row.branch_of : "",
        }]
      : [],
  );
}

async function loadAgency(
  client: SupabaseClient,
  agencyId: string,
): Promise<{ name: string; mode: AgencyMode; found: boolean; branchOf: string; test: boolean }> {
  const fallbackName = agencyId === PREVIEW_AGENCY_ID ? PREVIEW_AGENCY_NAME : "Agencia";
  // "*" keeps the read working before branches.sql adds branch_of.
  const { data, error } = await client
    .from("agencies")
    .select("*")
    .eq("agency_id", agencyId)
    .maybeSingle();
  if (error) {
    const nameOnly = await client.from("agencies").select("name").eq("agency_id", agencyId).maybeSingle();
    const name =
      !nameOnly.error && nameOnly.data && typeof nameOnly.data.name === "string" && nameOnly.data.name.trim()
        ? nameOnly.data.name.trim()
        : fallbackName;
    return { name, mode: "racing", found: true, branchOf: "", test: false };
  }
  const name = data && typeof data.name === "string" && data.name.trim() ? data.name.trim() : fallbackName;
  // A profile always points to an existing agency, so a missing row means it was removed.
  const branchOf = data && typeof data.branch_of === "string" ? data.branch_of : "";
  const test = Boolean(data && typeof data.personal_user_id === "string" && data.personal_user_id);
  return { name, mode: agencyModeFrom(data?.product_mode), found: data !== null, branchOf, test };
}

function localPreviewMode(): AgencyMode {
  if (typeof window === "undefined") {
    return "racing";
  }
  const value = new URLSearchParams(window.location.search).get("modo");
  if (value) {
    window.sessionStorage.setItem("hippo-preview-mode", value);
  }
  const stored = value || window.sessionStorage.getItem("hippo-preview-mode");
  if (stored === "lottery" || stored === "loteria") {
    return "lottery";
  }
  if (stored === "both" || stored === "ambas") {
    return "both";
  }
  return "racing";
}

export function AppShell({ children }: { children: ReactNode }) {
  const config = readSupabaseConfig();
  if (config === "incomplete") {
    return (
      <SessionNotice
        title="Falta conectar la base"
        detail="Están a medias la dirección y la clave pública. Hasta completarlas, el libro no se abre."
      />
    );
  }
  if (!config) {
    return <LocalShell>{children}</LocalShell>;
  }
  if (config.publicAccess) {
    return <PublicLedger config={config}>{children}</PublicLedger>;
  }
  return <RemoteShell config={config}>{children}</RemoteShell>;
}

function LocalShell({ children }: { children: ReactNode }) {
  const [agencyMode, setAgencyMode] = useState<AgencyMode>(localPreviewMode);
  const modeRef = useRef(agencyMode);
  modeRef.current = agencyMode;
  const addService = useCallback(async (service: AgencyService) => {
    let next: AgencyMode;
    try {
      next = addAgencyService(modeRef.current, service);
    } catch (caught) {
      throw new Error(ledgerErrorMessage(caught));
    }
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem("hippo-preview-mode", next);
    }
    setAgencyMode(next);
  }, []);
  const removeService = useCallback(async (service: AgencyService) => {
    let next: AgencyMode;
    try {
      next = removeAgencyService(modeRef.current, service);
    } catch (caught) {
      throw new Error(ledgerErrorMessage(caught));
    }
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem("hippo-preview-mode", next);
    }
    setAgencyMode(next);
  }, []);

  return (
    <LedgerProvider agencyMode={agencyMode} addService={addService} removeService={removeService}>
      <LotteryProvider open={openBrowserLottery}>{children}</LotteryProvider>
    </LedgerProvider>
  );
}

function PublicLedger({ config, children }: { config: SupabaseConfig; children: ReactNode }) {
  const clientRef = useRef<SupabaseClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = createAgencyClient(config);
  }
  const client = clientRef.current;
  const [phase, setPhase] = useState<
    { status: "loading" } | { status: "error" } | { status: "ready"; repository: Awaited<ReturnType<typeof openAgencyLedger>> }
  >({ status: "loading" });

  const open = useCallback(() => {
    setPhase({ status: "loading" });
    void openAgencyLedger(createSupabaseLedgerRemote(client), PREVIEW_AGENCY_ID)
      .then((repository) => {
        setPhase({ status: "ready", repository });
      })
      .catch(() => {
        setPhase({ status: "error" });
      });
  }, [client]);

  useEffect(() => {
    open();
  }, [open]);

  if (phase.status === "loading") {
    return <SessionNotice title="Cargando el libro…" />;
  }
  if (phase.status === "error") {
    return (
      <SessionNotice
        title="No se pudo abrir el libro"
        detail="Revisá la conexión e intentá de nuevo."
        actionLabel="Reintentar"
        onAction={open}
      />
    );
  }

  return (
    <LedgerProvider repository={phase.repository} persistence="agency">
      {children}
    </LedgerProvider>
  );
}

function RemoteShell({ config, children }: { config: SupabaseConfig; children: ReactNode }) {
  const choosingPassword = useRef<boolean | null>(null);
  const passwordChosen = useRef(false);
  if (choosingPassword.current === null) {
    choosingPassword.current = isChoosingPassword();
  }
  const clientRef = useRef<SupabaseClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = createAgencyClient(config);
  }
  const client = clientRef.current;
  const [phase, setPhase] = useState<Phase>({ status: "loading" });
  // ★ Ver como operador: what the screen shows for an administrator who owns the agency.
  const [viewAsOperator, setViewAsOperator] = useState(false);
  const toggleView = useCallback(() => setViewAsOperator((current) => !current), []);
  const [visit, setVisit] = useState<{
    agencyId: string;
    agencyName: string;
    repository: LedgerRepository;
    agencyMode: AgencyMode;
    readOnly: boolean;
    personal: boolean;
    /** Read-only visits only: the lottery book create-agency returned. */
    lotterySnapshot: LotterySnapshot | null;
  } | null>(null);
  const request = useRef(0);
  const openLottery = useCallback(
    (agencyId: string) => openLotteryLedger(createSupabaseLotteryRemote(client), agencyId),
    [client],
  );
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const visitRef = useRef(visit);
  visitRef.current = visit;
  // Another agency's lottery row is not readable with this session: a read-only
  // visit uses the copy create-agency returned, in memory, like its racing book.
  const visitLottery = visit?.readOnly ? visit.lotterySnapshot : undefined;
  const lotteryOpener = useMemo<OpenLottery>(
    () =>
      visitLottery === undefined
        ? openLottery
        : () => Promise.resolve(createInMemoryLotteryRepository(visitLottery)),
    [openLottery, visitLottery],
  );
  const addService = useCallback(async (service: AgencyService) => {
    const visit = visitRef.current;
    if (visit && !visit.personal) {
      throw new Error("No se pudo ampliar.");
    }
    const current = phaseRef.current;
    if (current.status !== "ready") {
      throw new Error("No se pudo ampliar.");
    }
    const agencyId = visit?.agencyId ?? current.agencyId;
    const agencyMode = visit?.agencyMode ?? current.agencyMode;
    let next: AgencyMode;
    try {
      next = addAgencyService(agencyMode, service);
    } catch (caught) {
      throw new Error(ledgerErrorMessage(caught));
    }
    const { data, error } = await client.functions.invoke("manage-operator", {
      body: { action: "add-service", service, agencyId },
    });
    if (error) {
      throw new Error(await readFunctionMessage(error, data));
    }
    let mode = next;
    try {
      mode = (await loadAgency(client, agencyId)).mode;
    } catch {
      mode = next;
    }
    if (visit) {
      setVisit((prev) => (prev && prev.agencyId === agencyId ? { ...prev, agencyMode: mode } : prev));
      return;
    }
    setPhase((prev) => (prev.status === "ready" ? { ...prev, agencyMode: mode } : prev));
  }, [client]);
  const removeService = useCallback(async (service: AgencyService) => {
    const visit = visitRef.current;
    if (visit && !visit.personal) {
      throw new Error("No se pudo quitar.");
    }
    const current = phaseRef.current;
    if (current.status !== "ready") {
      throw new Error("No se pudo quitar.");
    }
    const agencyId = visit?.agencyId ?? current.agencyId;
    const agencyMode = visit?.agencyMode ?? current.agencyMode;
    let next: AgencyMode;
    try {
      next = removeAgencyService(agencyMode, service);
    } catch (caught) {
      throw new Error(ledgerErrorMessage(caught));
    }
    const { data, error } = await client.functions.invoke("manage-operator", {
      body: { action: "remove-service", service, agencyId },
    });
    if (error) {
      throw new Error(await readFunctionMessage(error, data));
    }
    let mode = next;
    try {
      mode = (await loadAgency(client, agencyId)).mode;
    } catch {
      mode = next;
    }
    if (visit) {
      setVisit((prev) => (prev && prev.agencyId === agencyId ? { ...prev, agencyMode: mode } : prev));
      return;
    }
    setPhase((prev) => (prev.status === "ready" ? { ...prev, agencyMode: mode } : prev));
  }, [client]);

  async function adopt(session: Session | null) {
    const id = ++request.current;
    if (!session) {
      setPhase({ status: "signed-out" });
      return;
    }
    if (!passwordChosen.current && (choosingPassword.current || isChoosingPassword() || passwordStillPending(session))) {
      choosingPassword.current = true;
      if (!passwordStillPending(session)) {
        // Supabase drops the link from the address once it reads it. The flag on
        // the account keeps this screen after a reload or in another tab.
        void client.auth.updateUser({ data: { password_pending: true } });
      }
      setPhase({ status: "recovery" });
      return;
    }
    const memberships = await loadMemberships(client, session.user.id);
    if (id !== request.current) {
      return;
    }
    if (!memberships || memberships.length === 0) {
      setPhase({ status: "unassigned" });
      return;
    }
    try {
      // Each agency's name and mode. A removed one leaves the list.
      const open: (Membership & { name: string; mode: AgencyMode; branchOf: string; viaFullAccess?: boolean; test?: boolean })[] = [];
      for (const membership of memberships) {
        const agency = await loadAgency(client, membership.agencyId);
        if (agency.found) {
          open.push({ ...membership, name: agency.name, mode: agency.mode, branchOf: agency.branchOf, test: agency.test });
        }
      }
      // Full access: every other real agency, as owner, in one read.
      if (personMarks(memberships).canAccessAll) {
        for (const added of withFullAccess(open, await loadRealAgencies(client))) {
          if (added.extra) {
            open.push({ ...added, name: added.extra.name, mode: added.extra.mode, branchOf: added.extra.branchOf, viaFullAccess: true });
          }
        }
      }
      if (id !== request.current) {
        return;
      }
      const active = pickAgency(open, readRememberedAgency(session.user.id));
      if (!active) {
        setPhase({ status: "removed" });
        return;
      }
      const repository = await openAgencyLedger(createSupabaseLedgerRemote(client), active.agencyId);
      if (id !== request.current) {
        return;
      }
      setPhase({
        status: "ready",
        role: active.role,
        displayName: active.displayName,
        agencyName: active.name,
        agencyId: active.agencyId,
        userId: session.user.id,
        canInviteOwners: active.canInviteOwners,
        ...personMarks(memberships),
        email: session.user.email ?? "",
        agencyMode: active.mode,
        agencies: open.map((agency) => ({
          agencyId: agency.agencyId,
          name: agency.name,
          mode: agency.mode,
          role: agency.role,
          ...(agency.branchOf ? { branchOf: agency.branchOf } : {}),
          ...(agency.test ? { test: true } : {}),
          ...(agency.viaFullAccess ? { viaFullAccess: true } : {}),
        })),
        repository,
      });
    } catch {
      if (id !== request.current) {
        return;
      }
      setPhase({ status: "error" });
    }
  }

  useEffect(() => {
    let alive = true;
    const start = setTimeout(() => {
      if (!alive) {
        return;
      }
      void client.auth.getSession().then(({ data }) => {
        if (alive) {
          void adopt(data.session);
        }
      });
    }, 0);
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!alive || event === "INITIAL_SESSION") {
        return;
      }
      // Changing the password from Mi cuenta keeps the same agency and book open.
      if (event === "USER_UPDATED") {
        return;
      }
      if (event === "PASSWORD_RECOVERY") {
        choosingPassword.current = true;
        passwordChosen.current = false;
      }
      setTimeout(() => {
        if (alive) {
          void adopt(session);
        }
      }, 0);
    });
    return () => {
      alive = false;
      clearTimeout(start);
      data.subscription.unsubscribe();
    };
  }, [client]);

  async function signIn(email: string, password: string): Promise<string | null> {
    passwordChosen.current = true;
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      passwordChosen.current = false;
      return signInProblem(error.message);
    }
    if (data.session && passwordStillPending(data.session)) {
      void client.auth.updateUser({ data: { password_pending: false } });
    }
    return null;
  }

  async function resetPassword(email: string): Promise<string | null> {
    const redirectTo = typeof window === "undefined" ? undefined : window.location.origin;
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    return error ? "No se pudo enviar el correo. Revisá la conexión." : null;
  }

  async function savePassword(password: string): Promise<string | null> {
    const { error } = await client.auth.updateUser({ password, data: { password_pending: false } });
    if (error) {
      return "No se pudo guardar la contraseña. Revisá la conexión.";
    }
    choosingPassword.current = false;
    passwordChosen.current = true;
    clearPasswordLink();
    const { data } = await client.auth.getSession();
    await adopt(data.session);
    return null;
  }

  function signOut() {
    setVisit(null);
    setViewAsOperator(false);
    void client.auth.signOut();
  }

  /**
   * Mi cuenta: checks the current password with a separate client, so the open
   * session is not touched, and then saves the new one.
   */
  async function changePassword(current: string, next: string): Promise<string | null> {
    const ready = phaseRef.current;
    if (ready.status !== "ready" || !ready.email) {
      return "No se pudo cambiar la contraseña.";
    }
    const checker = createClient(config.url, config.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "hippo-pro-password-check" },
    });
    const { error: checkError } = await checker.auth.signInWithPassword({ email: ready.email, password: current });
    if (checkError) {
      return /invalid login/i.test(checkError.message)
        ? "La contraseña actual no es correcta."
        : "No se pudo cambiar la contraseña. Revisá la conexión.";
    }
    void checker.auth.signOut({ scope: "local" });
    const { error } = await client.auth.updateUser({ password: next });
    return error ? "No se pudo cambiar la contraseña. Revisá la conexión." : null;
  }

  /** Opens another agency of the same account, and remembers it for the next sign-in. */
  function switchAgency(agencyId: string) {
    const current = phaseRef.current;
    if (current.status !== "ready" || !current.agencies.some((agency) => agency.agencyId === agencyId)) {
      return;
    }
    rememberAgency(current.userId, agencyId);
    setVisit(null);
    if (agencyId === current.agencyId) {
      return;
    }
    setPhase({ status: "loading" });
    void client.auth.getSession().then(({ data }) => adopt(data.session));
  }

  /** A branch was just opened: read the account's agencies again and open it. */
  const openBranchAgency = useCallback(
    (agencyId: string) => {
      const current = phaseRef.current;
      if (current.status !== "ready") {
        return;
      }
      rememberAgency(current.userId, agencyId);
      setVisit(null);
      setPhase({ status: "loading" });
      void client.auth.getSession().then(({ data }) => adopt(data.session));
    },
    // adopt reads the latest session and phase through refs and the client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client],
  );

  function openVisit(agency: OpenedAgency) {
    setVisit({
      agencyId: agency.agencyId,
      agencyName: agency.agencyName,
      agencyMode: agency.agencyMode,
      repository: createInMemoryLedgerRepository(agency.snapshot),
      readOnly: true,
      personal: false,
      lotterySnapshot: agency.lotterySnapshot,
    });
  }

  async function openPersonal(agencyId: string, agencyName: string, agencyMode: AgencyMode): Promise<string | null> {
    try {
      const repository = await openAgencyLedger(createSupabaseLedgerRemote(client), agencyId);
      setVisit({
        agencyId,
        agencyName,
        agencyMode,
        repository,
        readOnly: false,
        personal: true,
        lotterySnapshot: null,
      });
      return null;
    } catch {
      return "No se pudo abrir la agencia.";
    }
  }

  if (phase.status === "loading") {
    return <SessionNotice title="Cargando el libro…" />;
  }
  if (phase.status === "signed-out") {
    return <SignInScreen onSubmit={signIn} onResetPassword={resetPassword} />;
  }
  if (phase.status === "recovery") {
    return <NewPasswordScreen onSubmit={savePassword} />;
  }
  if (phase.status === "unassigned") {
    return (
      <SessionNotice
        title="Esta cuenta no está habilitada"
        detail="El correo entra, pero todavía no pertenece a la agencia."
        actionLabel="Salir"
        onAction={signOut}
      />
    );
  }
  if (phase.status === "removed") {
    return (
      <SessionNotice
        title="Esta agencia ya no está en HippoPro"
        detail="Si es un error, hablá con quien te dio de alta."
        actionLabel="Salir"
        onAction={signOut}
      />
    );
  }
  if (phase.status === "error") {
    return (
      <SessionNotice
        title="No se pudo abrir el libro"
        detail="Revisá la conexión e intentá de nuevo."
        actionLabel="Reintentar"
        onAction={() => {
          setPhase({ status: "loading" });
          void client.auth.getSession().then(({ data }) => adopt(data.session));
        }}
      />
    );
  }

  const book = visit
    ? {
        repository: visit.repository,
        agencyName: visit.agencyName,
        agencyMode: visit.agencyMode,
        readOnly: visit.readOnly,
        personalVisit: visit.personal,
      }
    : {
        repository: phase.repository,
        agencyName: phase.agencyName,
        agencyMode: phase.agencyMode,
        readOnly: false,
        personalVisit: false,
      };

  // Only the developer account (the one with the Papelera) switches how it sees an agency it owns.
  const canSwitchView = phase.canManageTrash && phase.role === "owner";
  const shownRole: ViewerRole = canSwitchView && viewAsOperator ? "operator" : phase.role;
  const roleView = canSwitchView ? { viewing: shownRole, toggle: toggleView } : null;

  const pages = (
    <OperatorAdminProvider client={client} agencyId={phase.agencyId} canInviteOwners={phase.canInviteOwners}>
      <AgencyAdminProvider client={client} enabled={phase.canCreateAgencies}>
        <BranchAdminProvider client={client} onOpened={openBranchAgency}>
          <AgencyVisitProvider value={{ open: openVisit, openPersonal, leave: () => setVisit(null) }}>
            {children}
          </AgencyVisitProvider>
        </BranchAdminProvider>
      </AgencyAdminProvider>
    </OperatorAdminProvider>
  );

  return (
    <LedgerProvider
      key={visit?.agencyId ?? "home"}
      repository={book.repository}
      role={shownRole}
      displayName={phase.displayName}
      agencyName={book.agencyName}
      agencyMode={book.agencyMode}
      userId={phase.userId}
      canInviteOwners={phase.canInviteOwners}
      canCreateAgencies={phase.canCreateAgencies}
      canManageTrash={phase.canManageTrash}
      canAccessAll={phase.canAccessAll}
      userEmail={phase.email}
      changePassword={changePassword}
      agencies={phase.agencies}
      switchAgency={switchAgency}
      sessionAgencyId={phase.agencyId}
      persistence="agency"
      readOnly={book.readOnly}
      personalVisit={book.personalVisit}
      leaveVisit={() => setVisit(null)}
      signOut={signOut}
      addService={addService}
      removeService={removeService}
      roleView={roleView}
    >
      <LotteryProvider open={lotteryOpener}>
        {visit?.readOnly ? (
          pages
        ) : (
          <DayPhotoProvider client={client}>
            <DepositPhotoProvider client={client}>
              <CashPhotoProvider client={client}>
                <ExpensePhotoProvider client={client}>{pages}</ExpensePhotoProvider>
              </CashPhotoProvider>
            </DepositPhotoProvider>
          </DayPhotoProvider>
        )}
      </LotteryProvider>
    </LedgerProvider>
  );
}
