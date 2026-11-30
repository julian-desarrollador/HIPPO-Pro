import { useEffect, useMemo, useState } from "react";
import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { DataTable, type TableColumn } from "@/components/data-table";
import { Card, ScreenFrame } from "@/components/screen-frame";
import { ServiceIcons } from "@/components/service-tags";
import { ownedGroup } from "@/modules/identity/branch";
import { useBranchAdmin } from "@/modules/identity/branch-admin";
import { summarizeBranches, useLedger, type BranchBook, type BranchMonth } from "@/modules/ledger";

type Row = BranchMonth & { id: string; here: boolean };

/** Mis sucursales: each agency of the group in the month, and the group added up. */
export default function SucursalesScreen() {
  const { agencies, sessionAgencyId, switchAgency, viewMonth, canViewBalances, readOnly } = useLedger();
  const branches = useBranchAdmin();
  const group = useMemo(() => ownedGroup(agencies, sessionAgencyId), [agencies, sessionAgencyId]);
  const groupKey = group.map((agency) => `${agency.agencyId}:${agency.mode}`).join("|");
  // What was read, for which group. Another group shows Leyendo until its books arrive.
  const [read, setRead] = useState<{ key: string; books: BranchBook[] | null; error: string } | null>(null);
  const current = read && read.key === groupKey ? read : null;
  const books = current?.books ?? null;
  const error = current?.error ?? "";

  useEffect(() => {
    if (!branches || group.length === 0) {
      return;
    }
    let alive = true;
    branches
      .readBooks(group.map(({ agencyId, name, mode }) => ({ agencyId, name, mode })))
      .then((found) => {
        if (alive) {
          setRead({ key: groupKey, books: found, error: "" });
        }
      })
      .catch(() => {
        if (alive) {
          setRead({ key: groupKey, books: null, error: "No se pudieron leer las sucursales. Revisá la conexión." });
        }
      });
    return () => {
      alive = false;
    };
    // groupKey stands for the group: the same agencies read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches, groupKey]);

  if (!canViewBalances || readOnly || !branches || group.length < 2) {
    return (
      <ScreenFrame title="Mis sucursales">
        <Card>
          <Text className="text-base leading-6 text-ink">
            {!canViewBalances
              ? "Las sucursales las ve el dueño."
              : "Cuando abras una sucursal, acá vas a ver cada una y el total. Se abre desde tu nombre, arriba, en Abrir sucursal."}
          </Text>
        </Card>
      </ScreenFrame>
    );
  }

  const month = books ? summarizeBranches(books, viewMonth) : null;
  const rows: Row[] = (month?.rows ?? []).map((row) => ({ ...row, id: row.agencyId, here: row.agencyId === sessionAgencyId }));
  const isBranch = new Map(group.map((agency) => [agency.agencyId, Boolean(agency.branchOf)]));

  const columns: TableColumn<Row>[] = [
    {
      key: "name",
      header: "Agencia",
      compact: true,
      wrap: true,
      minWidth: 200,
      node: (row) => (
        <View className="min-w-0 gap-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-[17px] font-semibold text-navy">{row.name}</Text>
            <ServiceIcons mode={row.mode} />
          </View>
          <Text className="text-[13px] text-muted">
            {row.failed ? "No se pudo leer su libro." : isBranch.get(row.agencyId) ? "Sucursal" : "Principal"}
          </Text>
        </View>
      ),
    },
    { key: "earnings", header: "Ganancia", align: "right", compact: true, minWidth: 140, cents: (row) => row.earningsCents },
    { key: "expenses", header: "Gastos", align: "right", minWidth: 120, cents: (row) => row.agencyExpenseCents },
    { key: "withdrawals", header: "Retiros", align: "right", minWidth: 120, cents: (row) => row.partnerWithdrawalCents },
    { key: "balance", header: "Saldo del mes", align: "right", compact: true, minWidth: 150, cents: (row) => row.balanceCents },
    {
      key: "open",
      header: "",
      compact: true,
      align: "right",
      minWidth: 100,
      node: (row) =>
        row.here ? (
          <Text className="text-[15px] text-muted">Estás acá</Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Entrar a ${row.name}`}
            onPress={() => {
              switchAgency?.(row.agencyId);
              router.replace("/");
            }}
            className="cursor-pointer"
          >
            <Text className="text-[16px] font-semibold text-accent">Entrar</Text>
          </Pressable>
        ),
    },
  ];

  return (
    <ScreenFrame title="Mis sucursales">
      <Card>
        <Text className="text-[15px] leading-5 text-muted">
          Ganancia, gastos, retiros y saldo del mes de cada agencia, como en su Resultado. Abajo, el total del grupo.
        </Text>
      </Card>
      <View className="mt-4">
        {error ? (
          <Card>
            <Text className="text-[15px] text-negative">{error}</Text>
          </Card>
        ) : !month ? (
          <Card>
            <Text className="text-[15px] text-muted">Leyendo las sucursales…</Text>
          </Card>
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            footer={{
              values: {
                name: { text: month.failedCount > 0 ? "Total (sin las que no se leyeron)" : "Total del grupo" },
                earnings: { cents: month.total.earningsCents },
                expenses: { cents: month.total.agencyExpenseCents },
                withdrawals: { cents: month.total.partnerWithdrawalCents },
                balance: { cents: month.total.balanceCents },
              },
            }}
          />
        )}
      </View>
    </ScreenFrame>
  );
}
