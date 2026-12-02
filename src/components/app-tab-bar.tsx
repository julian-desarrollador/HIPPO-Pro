import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router, usePathname, type Href } from "expo-router";
import {
  TabList,
  Tabs,
  TabSlot,
  TabTrigger,
  type TabListProps,
  type TabTriggerSlotProps,
} from "expo-router/ui";
import { createContext, Children, isValidElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, Text, useWindowDimensions, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  desktopTopbarHeight,
  mobileBarHeight,
  sidebarRailWidth,
  sidebarWidth,
  wideLayout,
} from "@/constants/layout";
import { isLotteryPath, palette, usePalette } from "@/constants/palette";
import { ServiceIcons, ServiceLine, ServiceTags } from "@/components/service-tags";
import { AddServiceAction, AgencyServiceCards, RemoveServiceActions } from "@/components/add-service-card";
import { AccountPanel } from "@/components/account-panel";
import { AdminButton, AdminNote } from "@/components/admin-mark";
import { AgenciesPanel } from "@/components/agencies-panel";
import { ConfirmDialog, Dialog, SecondaryButton } from "@/components/form-controls";
import { HelpPanel } from "@/components/help-panel";
import { OpenBranchPanel } from "@/components/open-branch";
import { OperatorsPanel } from "@/components/operators-panel";
import { SidebarContext } from "@/components/sidebar-menu";
import { SupportInbox } from "@/components/support-inbox";
import { TrashPanel } from "@/components/trash-panel";
import { canOpenBranch, groupAgencies, ownedGroup } from "@/modules/identity/branch";
import { useBranchAdmin } from "@/modules/identity/branch-admin";
import { canAddService, useLedger, type AgencyChoice, type AgencyMode, type AgencyService, type RoleView, type ViewerRole } from "@/modules/ledger";

const TAB_ICONS = {
  home: "home",
  carga: "create",
  depositos: "swap-horizontal",
  gastos: "receipt",
  cuentas: "people",
  caja: "wallet",
  calendario: "calendar",
  historial: "time",
  resultado: "stats-chart",
  sucursales: "business",
} as const;

type TabIcon = keyof typeof TAB_ICONS;

const PAGE_TITLES: Record<string, string> = {
  "/": "Inicio",
  "/carga": "Carga del día",
  "/carga-dia": "Carga del día",
  "/depositos": "Depósitos",
  "/gastos": "Gastos",
  "/cuentas": "Cuentas corrientes",
  "/cuentas/index": "Cuentas corrientes",
  "/caja": "Caja del día",
  "/calendario": "Calendario",
  "/historial": "Historial",
  "/resultado": "Resultado",
  "/sucursales": "Mis sucursales",
  "/quiniela": "Inicio",
  "/quiniela/index": "Inicio",
  "/quiniela/carga": "Carga del día",
  "/quiniela/depositos": "Depósitos",
  "/quiniela/gastos": "Gastos",
  "/quiniela/historial": "Historial",
  "/quiniela/resultado": "Resultado",
};

const UNIFIED_ROUTES: Record<string, Href> = {
  "/": "/quiniela",
  "/carga": "/carga-dia",
  "/depositos": "/quiniela/depositos",
  "/gastos": "/quiniela/gastos",
  "/historial": "/quiniela/historial",
  "/resultado": "/quiniela/resultado",
  "/quiniela/carga": "/carga-dia",
};

function bettorPageTitle(
  pathname: string,
  bettors: { id: string; name: string }[] | undefined,
): string | null {
  if (
    !pathname.startsWith("/cuentas/") ||
    pathname === "/cuentas/" ||
    pathname === "/cuentas/index"
  ) {
    return null;
  }
  const id = pathname.slice("/cuentas/".length);
  return (
    bettors?.find((bettor) => bettor.id === id)?.name ?? "Cuentas corrientes"
  );
}

const NavChromeContext = createContext<"sidebar" | "bottom">("sidebar");

const pinnedToViewport = (
  Platform.OS === "web" ? { position: "fixed" } : { position: "absolute" }
) as ViewStyle;

export default function AppTabs() {
  const { canViewBalances, agencies, sessionAgencyId, readOnly } = useLedger();
  const branches = useBranchAdmin();
  // Mis sucursales: an owner with two agencies or more in the same group.
  const showBranches = canViewBalances && !readOnly && branches !== null && ownedGroup(agencies, sessionAgencyId).length >= 2;
  const [collapsed, setCollapsed] = useState(false);
  const [railOnly, setRailOnly] = useState(false);
  const width = useRef(new Animated.Value(sidebarWidth)).current;
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      if (!next) {
        setRailOnly(false);
      }
      Animated.timing(width, {
        toValue: next ? sidebarRailWidth : sidebarWidth,
        duration: 200,
        useNativeDriver: false,
      }).start(({ finished }) => {
        if (finished && next) {
          setRailOnly(true);
        }
      });
      return next;
    });
  }, [width]);

  return (
    <SidebarContext.Provider value={{ collapsed, railOnly, toggle, width }}>
    <Tabs>
      <TabSlot style={{ height: "100%" }} />
      <TabList asChild>
        <CustomTabList>
          <TabTrigger name="quiniela-inicio" href={"/quiniela" as Href} asChild>
            <TabButton icon="home">Inicio</TabButton>
          </TabTrigger>
          <TabTrigger name="home" href="/" asChild>
            <TabButton icon="home">Inicio</TabButton>
          </TabTrigger>
          <TabTrigger name="carga" href="/carga" asChild>
            <TabButton icon="carga">Carga</TabButton>
          </TabTrigger>
          <TabTrigger name="carga-dia" href={"/carga-dia" as Href} asChild>
            <TabButton icon="carga">Carga</TabButton>
          </TabTrigger>
          <TabTrigger name="depositos" href="/depositos" asChild>
            <TabButton icon="depositos">Depósitos</TabButton>
          </TabTrigger>
          <TabTrigger name="gastos" href="/gastos" asChild>
            <TabButton icon="gastos">Gastos</TabButton>
          </TabTrigger>
          <TabTrigger name="cuentas" href={"/cuentas" as Href} asChild>
            <TabButton icon="cuentas">Cuentas corrientes</TabButton>
          </TabTrigger>
          {/* Registers the bettor folder so /cuentas/{id} can open. It is not a menu item. */}
          <TabTrigger name="carpeta" href={"/cuentas/carpeta" as Href} />
          <TabTrigger name="caja" href={"/caja" as Href} asChild>
            <TabButton icon="caja">Caja del día</TabButton>
          </TabTrigger>
          <TabTrigger name="calendario" href={"/calendario" as Href} asChild>
            <TabButton icon="calendario">Calendario</TabButton>
          </TabTrigger>
          <TabTrigger name="historial" href="/historial" asChild>
            <TabButton icon="historial">Historial</TabButton>
          </TabTrigger>
          {canViewBalances ? (
            <TabTrigger name="resultado" href="/resultado" asChild>
              <TabButton icon="resultado">Resultado</TabButton>
            </TabTrigger>
          ) : null}
          <TabTrigger name="quiniela-carga" href={"/quiniela/carga" as Href} asChild>
            <TabButton icon="carga">Carga</TabButton>
          </TabTrigger>
          <TabTrigger name="quiniela-depositos" href={"/quiniela/depositos" as Href} asChild>
            <TabButton icon="depositos">Depósitos</TabButton>
          </TabTrigger>
          <TabTrigger name="quiniela-gastos" href={"/quiniela/gastos" as Href} asChild>
            <TabButton icon="gastos">Gastos</TabButton>
          </TabTrigger>
          <TabTrigger name="quiniela-historial" href={"/quiniela/historial" as Href} asChild>
            <TabButton icon="historial">Historial</TabButton>
          </TabTrigger>
          {canViewBalances ? (
            <TabTrigger name="quiniela-resultado" href={"/quiniela/resultado" as Href} asChild>
              <TabButton icon="resultado">Resultado</TabButton>
            </TabTrigger>
          ) : null}
          {/* Last in the menu, after the lottery pages too. */}
          {showBranches ? (
            <TabTrigger name="sucursales" href={"/sucursales" as Href} asChild>
              <TabButton icon="sucursales">Mis sucursales</TabButton>
            </TabTrigger>
          ) : null}
        </CustomTabList>
      </TabList>
    </Tabs>
    </SidebarContext.Provider>
  );
}

export function TabButton({
  icon,
  children,
  isFocused,
  ...props
}: TabTriggerSlotProps & { icon: TabIcon }) {
  const variant = useContext(NavChromeContext);
  const { collapsed } = useContext(SidebarContext);
  const iconOnly = variant === "sidebar" && collapsed;
  const pathname = usePathname();
  const palette = usePalette();
  const focused =
    icon === "cuentas"
      ? pathname === "/cuentas" || pathname.startsWith("/cuentas/")
      : Boolean(isFocused);

  if (variant === "bottom") {
    const bottomLabel = children === "Cuentas corrientes" ? "Cuentas" : children;
    return (
      <Pressable
        {...props}
        accessibilityRole="link"
        accessibilityLabel={typeof bottomLabel === "string" ? bottomLabel : undefined}
        className="min-w-0 flex-1 items-center gap-1 py-1"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        <Ionicons
          name={TAB_ICONS[icon]}
          size={24}
          color={focused ? palette.celeste : palette.chromeMuted}
        />
        <Text
          numberOfLines={1}
          className={
            focused
              ? "text-center text-[11px] font-semibold leading-4 text-white"
              : "text-center text-[11px] font-medium leading-4 text-chrome-muted"
          }
        >
          {bottomLabel}
        </Text>
      </Pressable>
    );
  }

  const label = typeof children === "string" ? children : undefined;

  return (
    <Pressable
      {...props}
      accessibilityRole="link"
      accessibilityLabel={label}
      className={
        iconOnly
          ? "w-full items-center justify-center py-3"
          : "w-full flex-row items-center gap-2.5 py-3 pr-5"
      }
      style={({ pressed }) => [
        {
          borderLeftWidth: 3,
          borderLeftColor: focused ? palette.celeste : "transparent",
          backgroundColor: focused ? palette.chromeActive : "transparent",
          paddingLeft: iconOnly ? 0 : 17,
        },
        pressed ? { opacity: 0.7 } : undefined,
      ]}
    >
      <Ionicons
        name={TAB_ICONS[icon]}
        size={iconOnly ? 22 : 20}
        color={focused ? palette.celeste : palette.chromeMuted}
      />
      {iconOnly ? null : (
        <Text
          className={
            focused
              ? "text-[17px] font-medium text-white"
              : "text-[17px] font-medium text-chrome-muted"
          }
        >
          {children}
        </Text>
      )}
    </Pressable>
  );
}

export function CustomTabList(props: TabListProps) {
  const { children, style: listStyle, ...rest } = props;
  const { role, displayName, agencyName, agencyMode, userId, canInviteOwners, canCreateAgencies, canManageTrash, setRole, signOut, snapshot, addService, removeService, readOnly, personalVisit, agencies, switchAgency, sessionAgencyId, roleView } = useLedger();
  const branchAdmin = useBranchAdmin();
  const branchOpener = role === "owner" && branchAdmin !== null && !readOnly && !personalVisit && canOpenBranch(agencies, sessionAgencyId);
  const [branchOpen, setBranchOpen] = useState(false);
  const serviceToAdd = role === "owner" && !readOnly ? canAddService(agencyMode) : null;
  const canRemoveService = role === "owner" && !readOnly && agencyMode === "both" && removeService !== null;
  const [operatorsOpen, setOperatorsOpen] = useState(false);
  const [agenciesOpen, setAgenciesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [myAccountOpen, setMyAccountOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const wide = useWindowDimensions().width >= wideLayout;
  const { collapsed, railOnly, toggle, width } = useContext(SidebarContext);
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const palette = usePalette();
  const pageTitle =
    bettorPageTitle(pathname, snapshot.bettors) ??
    PAGE_TITLES[pathname] ??
    "HippoPro";
  const items = Children.toArray(children).filter((child) => {
    const name = isValidElement(child) ? (child.props as { name?: string }).name : undefined;
    if (!name || name === "carpeta") {
      return false;
    }
    if (agencyMode === "racing") {
      return name !== "carga-dia" && !name.startsWith("quiniela");
    }
    if (name === "carga-dia") {
      return true;
    }
    if (name === "quiniela-carga" || name === "home" || name === "carga" || name === "depositos" || name === "gastos" || name === "historial" || name === "resultado") {
      return false;
    }
    if (agencyMode === "lottery" && name === "caja") {
      return false;
    }
    return true;
  });
  const overflow = !wide && items.length > 7;
  const barItems = overflow ? items.slice(0, 4) : items;
  const moreItems = overflow ? items.slice(4) : [];

  useEffect(() => {
    if (agencyMode === "racing") {
      if (isLotteryPath(pathname) || pathname === "/carga-dia") {
        router.replace("/");
      }
      return;
    }
    if (agencyMode === "lottery" && pathname === "/caja") {
      router.replace("/quiniela");
      return;
    }
    const target = UNIFIED_ROUTES[pathname];
    if (target) {
      router.replace(target);
    }
  }, [agencyMode, pathname]);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  return (
    <NavChromeContext.Provider value={wide ? "sidebar" : "bottom"}>
      <View
        {...rest}
        pointerEvents="box-none"
        style={[
          listStyle,
          {
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
            pointerEvents: "none",
          },
        ]}
      >
        {wide ? (
          <Animated.View
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              bottom: 0,
              width,
              overflow: "hidden",
              backgroundColor: palette.navy,
              borderRightWidth: 1,
              borderRightColor: palette.chromeActive,
              pointerEvents: "auto",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                height: desktopTopbarHeight,
                justifyContent: railOnly ? "center" : "space-between",
                paddingHorizontal: railOnly ? 0 : 16,
                gap: 8,
                borderBottomWidth: 1,
                borderBottomColor: palette.chromeActive,
              }}
            >
              {railOnly ? null : (
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Brand />
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={collapsed ? "Abrir menú" : "Cerrar menú"}
                onPress={toggle}
                className="h-9 w-9 cursor-pointer items-center justify-center">
                <Ionicons
                  name={collapsed ? "chevron-forward" : "chevron-back"}
                  size={22}
                  color="white"
                />
              </Pressable>
            </View>
            <AgencyBlock name={agencyName} mode={agencyMode} railOnly={railOnly} />
            {items}
          </Animated.View>
        ) : null}

        <Animated.View
          style={[
            wide ? { position: "absolute" } : pinnedToViewport,
            {
              top: 0,
              left: wide ? width : 0,
              right: 0,
              height: wide ? desktopTopbarHeight : mobileBarHeight,
              backgroundColor: palette.navy,
              borderBottomWidth: 1,
              borderBottomColor: palette.chromeActive,
              justifyContent: "center",
              paddingHorizontal: 16,
              pointerEvents: "auto",
            },
          ]}
        >
          <View className="flex-row items-center justify-between gap-3">
            {wide ? (
              <Text className="min-w-0 flex-1 font-serif text-[24px] text-white" numberOfLines={1}>
                {pageTitle}
              </Text>
            ) : (
              <Brand compact agencyName={agencyName} agencyMode={agencyMode} />
            )}
            {signOut ? (
              <AccountMenu
                role={role}
                displayName={displayName}
                open={accountOpen}
                onOpenChange={setAccountOpen}
                onSignOut={signOut}
                onOpenOperators={role === "owner" ? () => setOperatorsOpen(true) : null}
                onOpenAgencies={canCreateAgencies ? () => setAgenciesOpen(true) : null}
                onOpenTrash={canCreateAgencies && canManageTrash ? () => setTrashOpen(true) : null}
                onOpenMyAccount={() => setMyAccountOpen(true)}
                onOpenBranch={branchOpener ? () => setBranchOpen(true) : null}
                roleView={roleView}
                developer={canManageTrash}
                agencies={agencies}
                viewedAgencyId={snapshot.agencyId}
                onSwitchAgency={switchAgency}
                onOpenHelp={() => setHelpOpen(true)}
                onOpenSupport={canCreateAgencies ? () => setSupportOpen(true) : null}
                agencyMode={agencyMode}
                serviceToAdd={serviceToAdd && addService ? serviceToAdd : null}
                onAddService={serviceToAdd && addService ? () => addService(serviceToAdd) : null}
                canRemoveService={canRemoveService}
                onRemoveService={canRemoveService ? removeService : null}
              />
            ) : (
              <RoleSwitch role={role} onChange={setRole} />
            )}
          </View>
        </Animated.View>

        {wide ? null : (
          <View
            style={[
              pinnedToViewport,
              {
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 20,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: palette.navy,
                borderTopWidth: 1,
                borderTopColor: palette.chromeActive,
                paddingTop: 8,
                paddingBottom: Math.max(8, insets.bottom),
                paddingHorizontal: 4,
                pointerEvents: "auto",
              },
            ]}
          >
            {barItems}
            {overflow ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Más"
                onPress={() => setMoreOpen(true)}
                className="min-w-0 flex-1 items-center gap-1 py-1"
              >
                <Ionicons name="ellipsis-horizontal" size={24} color={moreOpen ? palette.celeste : palette.chromeMuted} />
                <Text className="text-center text-[11px] font-medium leading-4 text-chrome-muted">Más</Text>
              </Pressable>
            ) : null}
          </View>
        )}
        {overflow ? (
          <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)}>
            {moreItems}
          </MoreSheet>
        ) : null}
      </View>
      <OperatorsPanel
        visible={operatorsOpen}
        onClose={() => setOperatorsOpen(false)}
        onBack={() => {
          setOperatorsOpen(false);
          setAccountOpen(true);
        }}
        canInviteOwners={canInviteOwners}
        userId={userId}
      />
      <AgenciesPanel
        visible={agenciesOpen}
        onClose={() => setAgenciesOpen(false)}
        onBack={() => {
          setAgenciesOpen(false);
          setAccountOpen(true);
        }}
      />
      <HelpPanel
        visible={helpOpen}
        onClose={() => setHelpOpen(false)}
        onBack={() => {
          setHelpOpen(false);
          setAccountOpen(true);
        }}
        displayName={displayName}
        userId={userId}
        agencyId={readOnly ? "" : snapshot.agencyId}
      />
      {branchOpener ? (
        <OpenBranchPanel
          visible={branchOpen}
          onClose={() => setBranchOpen(false)}
          onBack={() => {
            setBranchOpen(false);
            setAccountOpen(true);
          }}
        />
      ) : null}
      <AccountPanel
        visible={myAccountOpen}
        onClose={() => setMyAccountOpen(false)}
        onBack={() => {
          setMyAccountOpen(false);
          setAccountOpen(true);
        }}
      />
      {canCreateAgencies && canManageTrash ? (
        <TrashPanel
          visible={trashOpen}
          onClose={() => setTrashOpen(false)}
          onBack={() => {
            setTrashOpen(false);
            setAccountOpen(true);
          }}
        />
      ) : null}
      {canCreateAgencies ? (
        <SupportInbox
          visible={supportOpen}
          onClose={() => setSupportOpen(false)}
          onBack={() => {
            setSupportOpen(false);
            setAccountOpen(true);
          }}
          userId={userId}
        />
      ) : null}
    </NavChromeContext.Provider>
  );
}

function MoreSheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const palette = usePalette();
  return (
    <View
      pointerEvents={open ? "box-none" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "yes" : "no-hide-descendants"}
      style={
        open
          ? {
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              zIndex: 30,
              justifyContent: "flex-end",
            }
        : { display: "none" }
      }
    >
      {open ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cerrar"
          onPress={onClose}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: palette.ink, opacity: 0.45 }}
        />
      ) : null}
      <View
        style={
          open
            ? {
                backgroundColor: palette.navy,
                borderTopLeftRadius: 16,
                borderTopRightRadius: 16,
                paddingTop: 12,
                paddingBottom: 24,
                paddingHorizontal: 8,
              }
            : undefined
        }
      >
        <NavChromeContext.Provider value="sidebar">{children}</NavChromeContext.Provider>
      </View>
    </View>
  );
}

function agencyInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 2);
}

const mark = require("../../assets/images/brand-mark.png");

function Brand({ compact = false, agencyName = "", agencyMode }: { compact?: boolean; agencyName?: string; agencyMode?: AgencyMode }) {
  const size = compact ? 40 : 52;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 10 : 24,
        flexShrink: 1,
      }}
    >
      <Image
        source={mark}
        contentFit="contain"
        accessibilityLabel="HippoPro"
        style={{ height: size, width: size, borderRadius: 12 }}
      />
      {/* On a phone, three short lines: a little air between them, inside the 72 px bar. */}
      <View style={{ flexShrink: 1, gap: compact ? 3 : 0 }}>
        <Text
          className="text-white"
          numberOfLines={1}
          style={{ fontFamily: "DMSans_700Bold", fontSize: compact ? 20 : 22, letterSpacing: -0.4, lineHeight: compact ? 23 : undefined }}
        >
          Hippo
          <Text style={{ color: palette.brand }}>Pro</Text>
        </Text>
        {compact && agencyName ? (
          <Text className="text-[13px] leading-4 text-chrome-muted" numberOfLines={1}>
            {agencyName}
          </Text>
        ) : null}
        {compact && agencyMode ? <ServiceLine mode={agencyMode} /> : null}
      </View>
    </View>
  );
}

function AgencyBlock({ name, mode, railOnly }: { name: string; mode: AgencyMode; railOnly: boolean }) {
  const palette = usePalette();
  if (railOnly) {
    return (
      <View style={{ alignItems: "center", paddingTop: 12 }}>
        <View
          accessibilityLabel={name}
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            borderWidth: 1,
            borderColor: palette.chromeActive,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: "white", fontFamily: "DMSans_600SemiBold", fontSize: 14 }}>
            {agencyInitials(name)}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View
      accessibilityLabel={name}
      style={{
        marginHorizontal: 12,
        marginTop: 12,
        marginBottom: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: palette.chromeActive,
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Ionicons name="storefront" size={20} color={palette.celeste} />
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            color: "white",
            fontFamily: "DMSans_600SemiBold",
            fontSize: 17,
          }}
          numberOfLines={2}
        >
          {name}
        </Text>
      </View>
      <ServiceTags mode={mode} tone="chrome" />
    </View>
  );
}

function AccountMenu({
  role,
  displayName,
  open,
  onOpenChange,
  onSignOut,
  onOpenOperators,
  onOpenAgencies,
  onOpenTrash,
  onOpenMyAccount,
  onOpenBranch,
  roleView,
  developer,
  agencies,
  viewedAgencyId,
  onSwitchAgency,
  onOpenHelp,
  onOpenSupport,
  agencyMode,
  serviceToAdd,
  onAddService,
  canRemoveService,
  onRemoveService,
}: {
  role: ViewerRole;
  displayName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSignOut: () => void;
  onOpenOperators: (() => void) | null;
  onOpenAgencies: (() => void) | null;
  onOpenTrash: (() => void) | null;
  onOpenMyAccount: () => void;
  /** Abrir sucursal: an owner of the agency open in the session. */
  onOpenBranch: (() => void) | null;
  /** ★ Ver como operador / Ver como dueño, for an administrator account. */
  roleView: RoleView | null;
  /** The developer account (it has the Papelera): its own buttons carry the star. */
  developer: boolean;
  /** This account's agencies. Agencias already lists them for whoever creates agencies. */
  agencies: readonly AgencyChoice[];
  viewedAgencyId: string;
  onSwitchAgency: ((agencyId: string) => void) | null;
  onOpenHelp: (() => void) | null;
  onOpenSupport: (() => void) | null;
  agencyMode: AgencyMode;
  serviceToAdd: AgencyService | null;
  onAddService: (() => Promise<void>) | null;
  canRemoveService: boolean;
  onRemoveService: ((service: AgencyService) => Promise<void>) | null;
}) {
  const [confirmingExit, setConfirmingExit] = useState(false);
  // The star is the developer's alone. Whoever else creates agencies (Fede) gets plain buttons.
  const ExtraButton = developer ? AdminButton : SecondaryButton;
  const roleLabel = role === "owner" ? "Dueño" : "Operador";
  const label = displayName.trim() ? `${displayName.trim()} · ${roleLabel}` : roleLabel;

  function askSignOut() {
    onOpenChange(false);
    setConfirmingExit(true);
  }

  const confirmExit = (
    <ConfirmDialog
      visible={confirmingExit}
      title="¿Salir?"
      confirmLabel="Salir"
      onCancel={() => setConfirmingExit(false)}
      onConfirm={() => {
        setConfirmingExit(false);
        onSignOut();
      }}
    />
  );

  if (onOpenOperators || onOpenAgencies || onOpenHelp) {
    const pick = (action: () => void) => {
      onOpenChange(false);
      action();
    };
    const menu = (openAdd?: () => void, openRemove?: (service: AgencyService) => void) => (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cuenta"
          onPress={() => onOpenChange(true)}
          className="min-w-0 flex-row items-center gap-1.5 rounded-md bg-chrome-active px-3 py-1.5"
          style={{ flexShrink: 1 }}
        >
          <Text className="text-[15px] font-semibold text-white" numberOfLines={1} style={{ flexShrink: 1 }}>
            {label}
          </Text>
          <Ionicons name="chevron-down" size={16} color="white" />
        </Pressable>
        <Dialog visible={open} title={label} onClose={() => onOpenChange(false)}>
          <View className="gap-3">
            <SecondaryButton label="Mi cuenta" onPress={() => pick(onOpenMyAccount)} />
            {agencies.length > 1 && onSwitchAgency ? (
              <YourAgencies
                agencies={agencies}
                viewedAgencyId={viewedAgencyId}
                onPick={(agencyId) => {
                  onOpenChange(false);
                  onSwitchAgency(agencyId);
                }}
              />
            ) : null}
            {onOpenOperators ? <SecondaryButton label="Operadores" onPress={() => pick(onOpenOperators)} /> : null}
            {onOpenBranch ? <SecondaryButton label="Abrir sucursal" onPress={() => pick(onOpenBranch)} /> : null}
            {onOpenHelp ? <SecondaryButton label="Ayuda" onPress={() => pick(onOpenHelp)} /> : null}
            {(serviceToAdd && openAdd) || (canRemoveService && openRemove) ? (
              <AgencyServiceCards
                mode={agencyMode}
                onAdd={
                  serviceToAdd && openAdd
                    ? () => {
                        onOpenChange(false);
                        openAdd();
                      }
                    : undefined
                }
                onRemove={
                  canRemoveService && openRemove
                    ? (service) => {
                        onOpenChange(false);
                        openRemove(service);
                      }
                    : undefined
                }
              />
            ) : null}
            {onOpenAgencies || onOpenTrash || onOpenSupport || roleView ? (
              <View className="gap-3 border-t border-line pt-3">
                {roleView ? (
                  <AdminButton
                    label={roleView.viewing === "owner" ? "Ver como operador" : "Ver como dueño"}
                    onPress={() => pick(roleView.toggle)}
                  />
                ) : null}
                {onOpenAgencies ? <ExtraButton label="Agencias" onPress={() => pick(onOpenAgencies)} /> : null}
                {onOpenTrash ? <ExtraButton label="Papelera" onPress={() => pick(onOpenTrash)} /> : null}
                {onOpenSupport ? <ExtraButton label="Consultas" onPress={() => pick(onOpenSupport)} /> : null}
                {developer ? <AdminNote /> : null}
              </View>
            ) : null}
            <SecondaryButton label="Salir" onPress={askSignOut} />
          </View>
        </Dialog>
        {confirmExit}
      </>
    );
    const withRemove = (openAdd?: () => void) =>
      canRemoveService && onRemoveService ? (
        <RemoveServiceActions onRemove={onRemoveService}>{(openRemove) => menu(openAdd, openRemove)}</RemoveServiceActions>
      ) : (
        menu(openAdd)
      );
    if (serviceToAdd && onAddService) {
      return (
        <AddServiceAction service={serviceToAdd} onAdd={onAddService}>
          {withRemove}
        </AddServiceAction>
      );
    }
    return withRemove();
  }

  return (
    <>
      <View className="min-w-0 flex-row items-center gap-2" style={{ flexShrink: 1 }}>
        <View className="min-w-0 rounded-md bg-chrome-active px-3 py-1.5">
          <Text className="text-[15px] font-semibold text-white" numberOfLines={1}>
            {label}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Salir"
          onPress={askSignOut}
          className="rounded-md px-2 py-1.5"
        >
          <Text className="text-[15px] font-semibold text-white">Salir</Text>
        </Pressable>
      </View>
      {confirmExit}
    </>
  );
}

/** Tus agencias: the agencies of an account that is in more than one. */
function YourAgencies({
  agencies,
  viewedAgencyId,
  onPick,
}: {
  agencies: readonly AgencyChoice[];
  viewedAgencyId: string;
  onPick: (agencyId: string) => void;
}) {
  const palette = usePalette();
  const ordered = groupAgencies(agencies);
  return (
    <View className="gap-2">
      <Text className="text-[15px] font-semibold uppercase text-muted" style={{ letterSpacing: 1 }}>
        Tus agencias
      </Text>
      <View className="overflow-hidden rounded-[14px] border border-line">
        {ordered.map((agency, index) => {
          const here = agency.agencyId === viewedAgencyId;
          const last = index === ordered.length - 1;
          const row = (
            <>
              <View className={`min-w-0 flex-1 flex-row flex-wrap items-center gap-2 ${agency.isBranch ? "pl-4" : ""}`}>
                {agency.isBranch ? <Ionicons name="return-down-forward" size={16} color={palette.muted} /> : null}
                <Text className="shrink text-[17px] font-semibold text-navy" numberOfLines={1}>
                  {agency.name}
                </Text>
                <ServiceIcons mode={agency.mode} />
                {agency.isBranch ? (
                  <View className="rounded-full bg-tint px-2 py-0.5">
                    <Text className="text-[13px] font-semibold text-navy">Sucursal</Text>
                  </View>
                ) : null}
              </View>
              {here ? (
                <Text className="shrink-0 text-[15px] text-muted">Estás acá</Text>
              ) : (
                <Ionicons name="chevron-forward" size={18} color={palette.accent} />
              )}
            </>
          );
          const rowClass = last
            ? "flex-row items-center gap-3 px-4 py-3"
            : "flex-row items-center gap-3 border-b border-line px-4 py-3";
          return here ? (
            <View key={agency.agencyId} className={rowClass}>
              {row}
            </View>
          ) : (
            <Pressable
              key={agency.agencyId}
              accessibilityRole="button"
              accessibilityLabel={`Ir a ${agency.name}`}
              onPress={() => onPick(agency.agencyId)}
              className={`cursor-pointer ${rowClass}`}
              style={({ pressed }) => (pressed ? { backgroundColor: palette.tint } : undefined)}
            >
              {row}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function RoleSwitch({
  role,
  onChange,
}: {
  role: ViewerRole;
  onChange: (role: ViewerRole) => void;
}) {
  return (
    <View className="flex-row rounded-lg bg-chrome-active p-0.5">
      <RoleOption
        label="Dueño"
        selected={role === "owner"}
        onPress={() => onChange("owner")}
      />
      <RoleOption
        label="Operador"
        selected={role === "operator"}
        onPress={() => onChange("operator")}
      />
    </View>
  );
}

function RoleOption({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={
        selected
          ? "rounded-md bg-celeste px-3 py-1.5"
          : "rounded-md px-3 py-1.5"
      }
    >
      <Text
        className={
          selected
            ? "text-[15px] font-semibold text-navy"
            : "text-[15px] text-chrome-muted"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}
