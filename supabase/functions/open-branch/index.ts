// An owner opens a branch of their agency, on their own (branches.sql).
// The branch is another agency: its own books, its own people. It points to
// the main agency of the group with branch_of, and remembers who opened it
// with created_by. An account opens up to branchLimit branches; past that it
// answers code branch-limit, and Julián opens more from Agencias.
// With copySettings, the new racing book takes the racetracks, percentages and
// expense categories of the agency it comes from, and the lottery book its
// games and percentages. Days, deposits, expenses, balances, bettors, cash and
// the schedule never move. people are user ids of that agency: each one joins
// the branch with the same role and name, without an email.
// A repeated name answers code name-taken unless allowDuplicateName comes.
// From the caller's own test agency (HippoPro Soporte), the branch is a test
// too: private to the caller, with a random id, no name check and outside
// the limit. Someone else's test never opens a branch.
// Runs with the service role inside Supabase.
// The app calls it with the caller's session and the anon key only.
// Keep the Spanish messages aligned with src/modules/identity/branch.ts.

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

import {
  agencyIdFromName,
  agencyNameProblem,
  corsHeaders,
  currentMonth,
  emptyAgencySnapshot,
  insertAgency,
  json,
  nameTaken,
  personalAgencyId,
  readText,
  removeAgency,
} from "../_shared/agencies.ts";

/** Keep aligned with BRANCH_LIMIT in src/modules/identity/branch.ts. */
const branchLimit = 10;

type Services = "racing" | "lottery" | "both";

function servicesOf(value: unknown): Services | null {
  return value === "racing" || value === "lottery" || value === "both" ? value : null;
}

/** The setup of a racing book, without a single movement. */
const racingSettingKeys = [
  "commissions",
  "racetracks",
  "hiddenRacetrackIds",
  "expenseCategories",
  "categoryLabels",
  "hiddenCategoryIds",
] as const;

function racingBook(agencyId: string, source: unknown, copySettings: boolean): Record<string, unknown> {
  const book = emptyAgencySnapshot(agencyId);
  if (!copySettings || !source || typeof source !== "object") {
    return book;
  }
  const from = source as Record<string, unknown>;
  for (const key of racingSettingKeys) {
    if (Array.isArray(from[key])) {
      book[key] = structuredClone(from[key]);
    } else if (key === "hiddenRacetrackIds" || key === "hiddenCategoryIds") {
      // The source never hid them: it shows every fixed racetrack or category.
      book[key] = [];
    }
  }
  return book;
}

/** Keep aligned with isLotterySnapshot in src/modules/ledger/adapters/outbound/lottery-snapshot.ts. */
function lotteryBook(agencyId: string, source: unknown, actorName: string): Record<string, unknown> | null {
  if (!source || typeof source !== "object") {
    return null;
  }
  const from = source as Record<string, unknown>;
  if (!Array.isArray(from.games)) {
    return null;
  }
  return {
    agencyId,
    activatedAt: new Date().toISOString(),
    activatedBy: actorName,
    month: currentMonth(),
    games: structuredClone(from.games),
    sales: [],
    deposits: [],
    expenses: [],
    openingCents: 0,
    audit: [],
    ...(from.hipicaDefaultApplied === true ? { hipicaDefaultApplied: true } : {}),
  };
}

/** Undoes a half-made branch: its people first, then the agency and its books. */
async function undo(admin: SupabaseClient, agencyId: string): Promise<void> {
  await admin.from("profiles").delete().eq("agency_id", agencyId);
  await removeAgency(admin, agencyId);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json(405, { message: "No se pudo completar." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return json(500, { message: "No se pudo completar." });
  }

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) {
    return json(401, { message: "Tenés que entrar para hacer esto." });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  const callerId = userData.user?.id;
  if (userError || !callerId) {
    return json(401, { message: "Tenés que entrar para hacer esto." });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, { message: "No se pudo completar." });
  }
  if (!body || typeof body !== "object") {
    return json(400, { message: "No se pudo completar." });
  }

  const sourceAgencyId = readText(body, "sourceAgencyId");
  const agencyName = readText(body, "name");
  const services = servicesOf((body as Record<string, unknown>).services);
  const copySettings = (body as Record<string, unknown>).copySettings === true;
  const allowDuplicateName = (body as Record<string, unknown>).allowDuplicateName === true;
  const rawPeople = (body as Record<string, unknown>).people;
  const people = Array.isArray(rawPeople)
    ? [...new Set(rawPeople.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : [];

  const nameProblem = agencyNameProblem(agencyName);
  if (nameProblem) {
    return json(400, { message: nameProblem });
  }
  if (!services) {
    return json(400, { message: "Elegí hípica, lotería o las dos." });
  }
  if (!sourceAgencyId) {
    return json(400, { message: "No se pudo abrir la sucursal." });
  }

  // Only an owner of that agency opens a branch of it.
  const { data: callerRow, error: callerError } = await admin
    .from("profiles")
    .select("role, display_name")
    .eq("user_id", callerId)
    .eq("agency_id", sourceAgencyId)
    .maybeSingle();
  if (callerError || !callerRow || callerRow.role !== "owner") {
    return json(403, { message: "Solo un dueño de la agencia abre una sucursal." });
  }

  // A real agency, or the caller's own test. Not someone else's test, not in the trash.
  const { data: source, error: sourceError } = await admin
    .from("agencies")
    .select("*")
    .eq("agency_id", sourceAgencyId)
    .maybeSingle();
  const test = source?.personal_user_id != null;
  if (sourceError || !source || source.archived_at != null || (test && source.personal_user_id !== callerId)) {
    return json(400, { message: "Desde esta agencia no se abre una sucursal." });
  }

  // The limit counts real branches only. A test branch is the developer's.
  if (!test) {
    const { count, error: countError } = await admin
      .from("agencies")
      .select("agency_id", { count: "exact", head: true })
      .eq("created_by", callerId)
      .not("branch_of", "is", null)
      .is("personal_user_id", null);
    if (countError) {
      return json(400, { message: "No se pudo abrir la sucursal." });
    }
    if ((count ?? 0) >= branchLimit) {
      return json(409, {
        message: `Llegaste a ${branchLimit} sucursales. Para abrir otra, escribinos.`,
        code: "branch-limit",
      });
    }
  }

  const name = agencyName.trim().replace(/\s+/g, " ");
  const baseId = test ? personalAgencyId(name) : agencyIdFromName(name);
  if (!test && !allowDuplicateName && await nameTaken(admin, baseId)) {
    return json(409, { message: "Ya hay una agencia con ese nombre.", code: "name-taken" });
  }

  // Groups stay flat: a branch of a branch belongs to the same main agency.
  const mainAgencyId = typeof source.branch_of === "string" && source.branch_of ? source.branch_of : sourceAgencyId;
  const created = await insertAgency(admin, baseId, name, services, test || allowDuplicateName, {
    branch_of: mainAgencyId,
    created_by: callerId,
    ...(test ? { personal_user_id: callerId } : {}),
  });
  if ("message" in created) {
    return json(created.status, created.code ? { message: created.message, code: created.code } : { message: created.message });
  }
  const agencyId = created.agencyId;
  const actorName = typeof callerRow.display_name === "string" && callerRow.display_name.trim()
    ? callerRow.display_name.trim()
    : "Dueño";

  // The racing book always exists, as in any agency.
  const { data: sourceLedger } = copySettings
    ? await admin.from("ledgers").select("snapshot").eq("agency_id", sourceAgencyId).maybeSingle()
    : { data: null };
  const { error: ledgerError } = await admin
    .from("ledgers")
    .insert({ agency_id: agencyId, snapshot: racingBook(agencyId, sourceLedger?.snapshot, copySettings) });
  if (ledgerError) {
    await undo(admin, agencyId);
    return json(400, { message: "No se pudo abrir la sucursal." });
  }

  // The lottery book starts with the same games and percentages. Without a copy,
  // the owner turns the lottery on from the app, as in any agency.
  if (copySettings && services !== "racing") {
    const { data: sourceLottery } = await admin
      .from("lottery_ledgers")
      .select("snapshot")
      .eq("agency_id", sourceAgencyId)
      .maybeSingle();
    const book = lotteryBook(agencyId, sourceLottery?.snapshot, actorName);
    if (book) {
      const { error: lotteryError } = await admin.from("lottery_ledgers").insert({ agency_id: agencyId, snapshot: book, version: 1 });
      if (lotteryError) {
        await undo(admin, agencyId);
        return json(400, { message: "No se pudo abrir la sucursal." });
      }
    }
  }

  // The caller owns the branch, with the name they use in the main agency.
  const { error: ownerError } = await admin.from("profiles").insert({
    user_id: callerId,
    agency_id: agencyId,
    role: "owner",
    display_name: actorName === "Dueño" ? "" : actorName,
    email: userData.user?.email ?? "",
    can_invite_owners: true,
    can_create_agencies: false,
  });
  if (ownerError) {
    await undo(admin, agencyId);
    return json(400, { message: "No se pudo abrir la sucursal." });
  }

  // The people chosen join with the role and name they have in that agency.
  const chosen = people.filter((id) => id !== callerId);
  if (chosen.length > 0) {
    const { data: rows, error: rowsError } = await admin
      .from("profiles")
      .select("user_id, role, display_name, email, can_invite_owners")
      .eq("agency_id", sourceAgencyId)
      .in("user_id", chosen);
    if (rowsError || !rows || rows.length !== chosen.length) {
      await undo(admin, agencyId);
      return json(400, { message: "Alguien de la lista ya no está en la agencia. Volvé a abrir el cuadro." });
    }
    const { error: peopleError } = await admin.from("profiles").insert(
      rows.map((row) => ({
        user_id: row.user_id,
        agency_id: agencyId,
        role: row.role === "owner" ? "owner" : "operator",
        display_name: typeof row.display_name === "string" ? row.display_name : "",
        email: typeof row.email === "string" ? row.email : "",
        can_invite_owners: row.role === "owner" && row.can_invite_owners === true,
        can_create_agencies: false,
      })),
    );
    if (peopleError) {
      await undo(admin, agencyId);
      return json(400, { message: "No se pudo sumar a esas personas." });
    }
  }

  return json(200, { ok: true, agencyId, branchOf: mainAgencyId, name, test });
});
