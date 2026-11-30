import type { AgencyMode } from "../ledger/domain/features";
import type { ViewerRole } from "../ledger/domain/types";

/** Keep aligned with branchLimit in supabase/functions/open-branch/index.ts. */
export const BRANCH_LIMIT = 10;

export type BranchServices = AgencyMode;

export const branchServiceOptions: { id: BranchServices; label: string }[] = [
  { id: "racing", label: "Hípica" },
  { id: "lottery", label: "Lotería" },
  { id: "both", label: "Hípica y lotería" },
];

const nameMaxLength = 80;

function idFromName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Keep aligned with agencyNameProblem in supabase/functions/_shared/agencies.ts. */
export function branchProblem(name: string, services: BranchServices | null): string | null {
  const clean = name.trim();
  if (!clean) {
    return "Escribí el nombre de la sucursal.";
  }
  if (clean.length > nameMaxLength) {
    return "El nombre de la sucursal es muy largo.";
  }
  if (!idFromName(clean)) {
    return "El nombre de la sucursal necesita letras o números.";
  }
  if (!services) {
    return "Elegí hípica, lotería o las dos.";
  }
  return null;
}

export type OpenBranchInput = {
  sourceAgencyId: string;
  name: string;
  services: BranchServices;
  copySettings: boolean;
  /** The people of the main agency who join the branch. */
  people: readonly string[];
  allowDuplicateName?: boolean;
};

/** The body open-branch reads. */
export function openBranchBody(input: OpenBranchInput): Record<string, unknown> {
  return {
    sourceAgencyId: input.sourceAgencyId,
    name: input.name.trim().replace(/\s+/g, " "),
    services: input.services,
    copySettings: input.copySettings,
    people: [...new Set(input.people)],
    allowDuplicateName: input.allowDuplicateName === true,
  };
}

/** What the open-branch codes mean on screen. */
export function branchCodeMessage(code: string, fallback: string): string {
  if (code === "branch-limit") {
    return `Llegaste a ${BRANCH_LIMIT} sucursales. Para abrir otra, escribinos.`;
  }
  if (code === "name-taken") {
    return "Ya hay una agencia con ese nombre.";
  }
  return fallback;
}

type GroupedAgency = {
  agencyId: string;
  name: string;
  role: ViewerRole;
  branchOf?: string;
  /** Opened with full access, not as a member. */
  viaFullAccess?: boolean;
};

/** The group an agency belongs to: its main agency, or itself. */
export function groupKey(agency: { agencyId: string; branchOf?: string }): string {
  return agency.branchOf || agency.agencyId;
}

/**
 * The agencies in menu order: each main agency, and its branches right below,
 * by name. A branch whose main agency is not in the list stays where it was.
 */
export function groupAgencies<T extends { agencyId: string; name: string; branchOf?: string }>(
  agencies: readonly T[],
): (T & { isBranch: boolean })[] {
  const ids = new Set(agencies.map((agency) => agency.agencyId));
  const branchesOf = new Map<string, T[]>();
  for (const agency of agencies) {
    if (agency.branchOf && ids.has(agency.branchOf)) {
      branchesOf.set(agency.branchOf, [...(branchesOf.get(agency.branchOf) ?? []), agency]);
    }
  }
  const ordered: (T & { isBranch: boolean })[] = [];
  for (const agency of agencies) {
    if (agency.branchOf && ids.has(agency.branchOf)) {
      continue;
    }
    ordered.push({ ...agency, isBranch: Boolean(agency.branchOf) });
    const branches = [...(branchesOf.get(agency.agencyId) ?? [])].sort((left, right) => left.name.localeCompare(right.name, "es"));
    for (const branch of branches) {
      ordered.push({ ...branch, isBranch: true });
    }
  }
  return ordered;
}

/**
 * Mis sucursales: the agencies of the open agency's group that the account
 * owns as a member, main agency first. Full access does not count.
 */
export function ownedGroup<T extends GroupedAgency>(agencies: readonly T[], agencyId: string): T[] {
  const current = agencies.find((agency) => agency.agencyId === agencyId);
  if (!current) {
    return [];
  }
  const key = groupKey(current);
  const owned = agencies.filter(
    (agency) => agency.role === "owner" && !agency.viaFullAccess && groupKey(agency) === key,
  );
  return groupAgencies(owned).map(({ isBranch: _isBranch, ...agency }) => agency as unknown as T);
}

/** Opens a branch from here: an owner, as a member, of the agency open in the session. */
export function canOpenBranch(agencies: readonly GroupedAgency[], agencyId: string): boolean {
  const current = agencies.find((agency) => agency.agencyId === agencyId);
  return Boolean(current && current.role === "owner" && !current.viaFullAccess);
}
