import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BRANCH_LIMIT, branchCodeMessage, branchProblem, canOpenBranch, groupAgencies, openBranchBody, ownedGroup } from "./branch";

const agencies = [
  { agencyId: "agencia-dolores", name: "Agencia Dolores", role: "owner" as const },
  { agencyId: "lavalle-1442", name: "Lavalle 1442", role: "owner" as const, viaFullAccess: true },
  { agencyId: "dolores-norte", name: "Dolores Norte", role: "owner" as const, branchOf: "agencia-dolores" },
  { agencyId: "dolores-centro", name: "Dolores Centro", role: "operator" as const, branchOf: "agencia-dolores" },
  { agencyId: "dolores-av", name: "Avenida", role: "owner" as const, branchOf: "agencia-dolores" },
];

describe("sucursales", () => {
  it("pide nombre y servicios, como la función", () => {
    assert.equal(branchProblem("  ", "racing"), "Escribí el nombre de la sucursal.");
    assert.equal(branchProblem("---", "racing"), "El nombre de la sucursal necesita letras o números.");
    assert.equal(branchProblem("x".repeat(81), "racing"), "El nombre de la sucursal es muy largo.");
    assert.equal(branchProblem("Dolores Norte", null), "Elegí hípica, lotería o las dos.");
    assert.equal(branchProblem("Dolores Norte", "both"), null);
  });

  it("arma el pedido con el nombre limpio y cada persona una vez", () => {
    assert.deepEqual(
      openBranchBody({
        sourceAgencyId: "agencia-dolores",
        name: "  Dolores   Norte ",
        services: "both",
        copySettings: true,
        people: ["u2", "u3", "u2"],
      }),
      {
        sourceAgencyId: "agencia-dolores",
        name: "Dolores Norte",
        services: "both",
        copySettings: true,
        people: ["u2", "u3"],
        allowDuplicateName: false,
      },
    );
  });

  it("explica el tope y el nombre repetido", () => {
    assert.equal(branchCodeMessage("branch-limit", ""), `Llegaste a ${BRANCH_LIMIT} sucursales. Para abrir otra, escribinos.`);
    assert.equal(branchCodeMessage("name-taken", ""), "Ya hay una agencia con ese nombre.");
    assert.equal(branchCodeMessage("", "No se pudo."), "No se pudo.");
  });

  it("en el menú, las sucursales van debajo de su principal, por nombre", () => {
    assert.deepEqual(
      groupAgencies(agencies).map((agency) => [agency.agencyId, agency.isBranch]),
      [
        ["agencia-dolores", false],
        ["dolores-av", true],
        ["dolores-centro", true],
        ["dolores-norte", true],
        ["lavalle-1442", false],
      ],
    );
  });

  it("una sucursal sin su principal en la lista queda en su lugar", () => {
    const alone = [agencies[3], agencies[1]];
    assert.deepEqual(
      groupAgencies(alone).map((agency) => [agency.agencyId, agency.isBranch]),
      [
        ["dolores-centro", true],
        ["lavalle-1442", false],
      ],
    );
  });

  it("el panel junta las agencias del grupo de las que es dueño, sin el acceso total", () => {
    assert.deepEqual(
      ownedGroup(agencies, "dolores-norte").map((agency) => agency.agencyId),
      ["agencia-dolores", "dolores-av", "dolores-norte"],
    );
    assert.deepEqual(ownedGroup(agencies, "lavalle-1442").map((agency) => agency.agencyId), []);
    assert.deepEqual(ownedGroup(agencies, "no-esta"), []);
  });

  it("abre una sucursal el dueño de la agencia abierta, no un operador ni el acceso total", () => {
    assert.equal(canOpenBranch(agencies, "agencia-dolores"), true);
    assert.equal(canOpenBranch(agencies, "dolores-centro"), false);
    assert.equal(canOpenBranch(agencies, "lavalle-1442"), false);
  });
});
