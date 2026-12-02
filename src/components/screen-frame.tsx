import { useState, type ReactNode } from "react";
import { Animated, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";

import { AdminStar } from "@/components/admin-mark";
import { monthTitle, shiftMonth } from "@/components/calendar-grid";
import { ConfirmDialog, SecondaryButton } from "@/components/form-controls";
import { useAgencyAdmin } from "@/modules/identity/agency-admin";
import { useDesktopSidebarWidth } from "@/components/sidebar-menu";
import { desktopTopbarHeight, mobileBarHeight, mobileTabBarHeight, wideLayout } from "@/constants/layout";
import { usePalette } from "@/constants/palette";
import { useLedger } from "@/modules/ledger";

export function ScreenFrame({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const wide = useWindowDimensions().width >= wideLayout;
  const menuWidth = useDesktopSidebarWidth();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const { viewMonth, setViewMonth, readOnly, personalVisit, agencyName, snapshot, leaveVisit, roleView, canManageTrash } = useLedger();
  const admin = useAgencyAdmin();
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [removalError, setRemovalError] = useState("");

  async function removePersonalAgency() {
    if (!admin) {
      return;
    }
    const problem = await admin.removePersonal(snapshot.agencyId);
    if (problem) {
      setRemovalError(problem);
      setConfirmingRemoval(false);
      return;
    }
    setRemovalError("");
    setConfirmingRemoval(false);
    leaveVisit();
  }
  const gutter = wide ? 32 : 20;

  return (
    <SafeAreaView className="flex-1 bg-canvas" accessibilityLabel={title}>
      <View style={{ flex: 1, flexDirection: "row", minWidth: 0 }}>
        {menuWidth === 0 ? null : (
          <Animated.View style={{ width: menuWidth, flexShrink: 0 }} />
        )}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, minWidth: 0 }}
          contentContainerStyle={{
            width: "100%",
            paddingLeft: gutter,
            paddingRight: gutter,
            paddingTop: (wide ? desktopTopbarHeight : mobileBarHeight) + 20,
            paddingBottom: wide ? 48 : mobileTabBarHeight + insets.bottom + 24,
          }}>
          <View style={{ width: "100%", minWidth: 0 }}>
          {roleView?.viewing === "operator" ? (
            <View className="mb-4 flex-row flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-amber-soft px-4 py-3">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <AdminStar />
                <Text className="min-w-0 flex-1 text-[17px] font-semibold text-amber-ink">
                  Estás viendo la app como un operador.
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Volver a ver como dueño" onPress={roleView.toggle} className="cursor-pointer">
                <Text className="text-[17px] font-semibold text-accent">Volver a dueño</Text>
              </Pressable>
            </View>
          ) : null}
          {readOnly || personalVisit ? (
            <View className="mb-4 flex-row flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-card px-4 py-3">
              {/* The developer account sees the star here. Whoever else looks at another agency does not. */}
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                {canManageTrash ? <AdminStar /> : null}
                <Text className="min-w-0 flex-1 text-[17px] font-semibold text-navy">
                  {personalVisit ? `Estás en ${agencyName}. Agencia de prueba.` : `Estás mirando ${agencyName}. Solo lectura.`}
                </Text>
              </View>
              <View className="flex-row items-center gap-3">
                {personalVisit && admin ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Quitar agencia de prueba"
                    onPress={() => {
                      setRemovalError("");
                      setConfirmingRemoval(true);
                    }}
                    className="cursor-pointer"
                  >
                    <Text className="text-[17px] font-semibold text-negative">Quitar</Text>
                  </Pressable>
                ) : null}
                <SecondaryButton label="Volver" onPress={leaveVisit} />
              </View>
              {removalError ? <Text className="w-full text-[15px] text-negative">{removalError}</Text> : null}
            </View>
          ) : null}
          <ConfirmDialog
            visible={confirmingRemoval}
            title={`¿Quitar ${agencyName}?`}
            detail="Sale de la lista. Si fue un error, se puede recuperar."
            confirmLabel="Quitar"
            onCancel={() => setConfirmingRemoval(false)}
            onConfirm={() => void removePersonalAgency()}
          />
          <View className="flex-row flex-wrap items-center gap-2">
            <View className="flex-row items-center rounded-full border border-line bg-card">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Mes anterior"
                onPress={() => setViewMonth(shiftMonth(viewMonth, -1))}
                className="h-8 w-8 cursor-pointer items-center justify-center">
                <Ionicons name="chevron-back" size={18} color={palette.accent} />
              </Pressable>
              <Text className="min-w-[128px] text-center text-[15px] font-semibold text-navy">{monthTitle(viewMonth)}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Mes siguiente"
                onPress={() => setViewMonth(shiftMonth(viewMonth, 1))}
                className="h-8 w-8 cursor-pointer items-center justify-center">
                <Ionicons name="chevron-forward" size={18} color={palette.accent} />
              </Pressable>
            </View>
          </View>
            <View className="mt-5 gap-4">{children}</View>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View className="rounded-[14px] border border-line bg-card p-5">{children}</View>;
}

export function NoRacetracksCard() {
  const { canViewBalances, readOnly } = useLedger();
  return (
    <Card>
      <Text className="font-sans text-[24px] font-semibold text-navy">Todavía no hay hipódromos</Text>
      <Text className="mt-2 text-[17px] leading-6 text-ink">
        {readOnly
          ? "Esta agencia todavía no tiene hipódromos."
          : canViewBalances
          ? "Agregá el primero en Inicio, con su comisión. Después se carga acá."
          : "El dueño los agrega en Inicio. Después se carga acá."}
      </Text>
    </Card>
  );
}

export function SectionTitle({ title, trailing }: { title: string; trailing?: ReactNode }) {
  return (
    <View className="flex-row items-center gap-2">
      <Text className="text-[15px] font-semibold uppercase text-muted" style={{ letterSpacing: 1 }}>
        {title}
      </Text>
      <View className="h-px flex-1 bg-line" />
      {/* An amount never shrinks: a long title wraps instead. */}
      {trailing ? <View style={{ flexShrink: 0 }}>{trailing}</View> : null}
    </View>
  );
}
