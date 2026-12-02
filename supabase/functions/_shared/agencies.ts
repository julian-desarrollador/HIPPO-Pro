// What create-agency and open-branch share to make an agency: the id from the
// name, the name check, the empty book, the insert and the undo.
// Runs with the service role inside Supabase.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function readText(body: object, key: string): string {
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

export const agencyNameMaxLength = 80;

const doloresRacetrackIds = ["san-isidro", "palermo", "la-plata"];
const doloresPartnerCategoryIds = ["adelanto-fede", "adelanto-mati", "retiro-sag-fede", "retiro-sag-mati"];

export function agencyIdFromName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

/** Keep aligned with branchProblem in src/modules/identity/branch.ts. */
export function agencyNameProblem(agencyName: string): string | null {
  const name = agencyName.trim();
  if (!name) {
    return "Escribí el nombre de la agencia.";
  }
  if (name.length > agencyNameMaxLength) {
    return "El nombre de la agencia es muy largo.";
  }
  if (!agencyIdFromName(name)) {
    return "El nombre de la agencia necesita letras o números.";
  }
  return null;
}

/** A test agency's id: the name and a random suffix, so two tests never collide. */
export function personalAgencyId(name: string): string {
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  return `${agencyIdFromName(name)}-${suffix}`;
}

export function currentMonth(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  return `${year}-${month}`;
}

/** Keep aligned with createEmptyAgencySnapshot in src/modules/ledger/adapters/outbound/starting-snapshot.ts. */
export function emptyAgencySnapshot(agencyId: string): Record<string, unknown> {
  return {
    agencyId,
    month: currentMonth(),
    days: [],
    deposits: [],
    expenses: [],
    openingBalances: [],
    hiddenRacetrackIds: doloresRacetrackIds,
    hiddenCategoryIds: doloresPartnerCategoryIds,
  };
}

export function productModeOf(value: unknown): "racing" | "lottery" | "both" {
  return value === "lottery" || value === "both" ? value : "racing";
}

/** A live, real agency already uses a name that makes this id. */
export async function nameTaken(admin: SupabaseClient, baseId: string): Promise<boolean> {
  const { data } = await admin
    .from("agencies")
    .select("agency_id, name")
    .is("archived_at", null)
    .is("personal_user_id", null);
  return (data ?? []).some((row) => typeof row.name === "string" && agencyIdFromName(row.name) === baseId);
}

/** The agency row and both books. Undoes a half-made agency, and ends a purge. */
export async function removeAgency(admin: SupabaseClient, agencyId: string): Promise<boolean> {
  const { error: lotteryError } = await admin.from("lottery_ledgers").delete().eq("agency_id", agencyId);
  if (lotteryError) {
    return false;
  }
  const { error: ledgerError } = await admin.from("ledgers").delete().eq("agency_id", agencyId);
  if (ledgerError) {
    return false;
  }
  const { error: agencyError } = await admin.from("agencies").delete().eq("agency_id", agencyId);
  return !agencyError;
}

export type AgencyInsert = { agencyId: string } | { status: number; message: string; code?: string };

/**
 * A new agency gets the first free id (-2, -3...). A live agency with the same
 * name stops it with code name-taken, so the app can warn; with
 * allowDuplicateName it goes on to the next id. An id held by a removed agency,
 * or by an agency with another name, is skipped the same way. extra adds
 * columns to the row, such as branch_of and created_by for a branch.
 */
export async function insertAgency(
  admin: SupabaseClient,
  baseId: string,
  name: string,
  productMode: string,
  allowDuplicateName = false,
  extra: Record<string, unknown> = {},
): Promise<AgencyInsert> {
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const agencyId = attempt === 1 ? baseId : `${baseId}-${attempt}`;
    const { error } = await admin.from("agencies").insert({ ...extra, agency_id: agencyId, name, product_mode: productMode });
    if (!error) {
      return { agencyId };
    }
    if (error.code !== "23505") {
      return { status: 400, message: "No se pudo crear la agencia." };
    }
    const { data: existing } = await admin
      .from("agencies")
      .select("name, archived_at")
      .eq("agency_id", agencyId)
      .maybeSingle();
    // "Lavalle 1442 2" also owns lavalle-1442-2, but it is another name: skip it.
    const sameName = typeof existing?.name === "string" && agencyIdFromName(existing.name) === baseId;
    if (existing?.archived_at == null && sameName && !allowDuplicateName) {
      return { status: 409, message: "Ya hay una agencia con ese nombre.", code: "name-taken" };
    }
  }
  return { status: 400, message: "No se pudo crear la agencia." };
}
