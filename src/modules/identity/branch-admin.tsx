import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readBranchBooks } from "../ledger/adapters/outbound/branch-books";
import type { BranchBook } from "../ledger/application/use-cases/summarize-branches";
import type { AgencyMode } from "../ledger/domain/features";
import { branchCodeMessage, branchProblem, openBranchBody, type OpenBranchInput } from "./branch";
import { readFunctionError } from "./operator-admin";

export type OpenBranchResult =
  | { ok: true; agencyId: string }
  /** code: name-taken asks before going on; branch-limit stops. */
  | { ok: false; problem: string; code: string };

type BranchAdmin = {
  /** Opens the branch. On success, the app switches to it. */
  open: (input: OpenBranchInput) => Promise<OpenBranchResult>;
  /** The books of the group, read with this session. */
  readBooks: (agencies: readonly { agencyId: string; name: string; mode: AgencyMode }[]) => Promise<BranchBook[]>;
};

const BranchAdminContext = createContext<BranchAdmin | null>(null);

export function BranchAdminProvider({
  client,
  onOpened,
  children,
}: {
  client: SupabaseClient;
  /** Reloads the agencies of the account and opens the new branch. */
  onOpened: (agencyId: string) => void;
  children: ReactNode;
}) {
  const value = useMemo<BranchAdmin>(
    () => ({
      async open(input) {
        const problem = branchProblem(input.name, input.services);
        if (problem) {
          return { ok: false, problem, code: "" };
        }
        const { data, error } = await client.functions.invoke("open-branch", { body: openBranchBody(input) });
        if (error) {
          const { message, code } = await readFunctionError(error, data);
          return { ok: false, problem: branchCodeMessage(code, message), code };
        }
        const agencyId = data && typeof data === "object" && typeof (data as { agencyId?: unknown }).agencyId === "string"
          ? (data as { agencyId: string }).agencyId
          : "";
        if (!agencyId) {
          return { ok: false, problem: "No se pudo abrir la sucursal.", code: "" };
        }
        onOpened(agencyId);
        return { ok: true, agencyId };
      },
      readBooks(agencies) {
        return readBranchBooks(client, agencies);
      },
    }),
    [client, onOpened],
  );
  return <BranchAdminContext.Provider value={value}>{children}</BranchAdminContext.Provider>;
}

/** Null in the local preview, without a session. */
export function useBranchAdmin(): BranchAdmin | null {
  return useContext(BranchAdminContext);
}
