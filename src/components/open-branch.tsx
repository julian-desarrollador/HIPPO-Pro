import { useEffect, useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";

import { AdminStar } from "@/components/admin-mark";
import { ConfirmNotice, NoticeLine } from "@/components/confirm-notice";
import {
  ChoiceChips,
  ConfirmDialog,
  Dialog,
  Feedback,
  Field,
  MultiChoiceChips,
  PrimaryButton,
  TextField,
} from "@/components/form-controls";
import { wideLayout } from "@/constants/layout";
import { branchServiceOptions, type BranchServices, type OpenBranchInput } from "@/modules/identity/branch";
import { useBranchAdmin } from "@/modules/identity/branch-admin";
import { useOperatorAdmin } from "@/modules/identity/operator-admin";
import { useLedger } from "@/modules/ledger";

type Person = { id: string; label: string };

/** Abrir sucursal: another agency of this owner, with what they choose to bring. */
export function OpenBranchPanel({
  visible,
  onClose,
  onBack,
}: {
  visible: boolean;
  onClose: () => void;
  onBack: () => void;
}) {
  const { agencyName, agencyMode, sessionAgencyId, userId, agencies } = useLedger();
  const testAgency = agencies.find((agency) => agency.agencyId === sessionAgencyId)?.test === true;
  const wide = useWindowDimensions().width >= wideLayout;
  const branches = useBranchAdmin();
  const directory = useOperatorAdmin();
  const [name, setName] = useState("");
  const [services, setServices] = useState<BranchServices>(agencyMode);
  const [copySettings, setCopySettings] = useState(true);
  const [people, setPeople] = useState<Person[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [peopleError, setPeopleError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [askName, setAskName] = useState<OpenBranchInput | null>(null);

  useEffect(() => {
    if (!visible || !directory) {
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const [owners, operators] = await Promise.all([directory.listOwners(), directory.list()]);
        if (!alive) {
          return;
        }
        const label = (displayName: string, email: string, role: string) => `${displayName.trim() || email} · ${role}`;
        setPeopleError("");
        setPeople([
          ...owners.filter((owner) => owner.userId !== userId).map((owner) => ({ id: owner.userId, label: label(owner.displayName, owner.email, "Dueño") })),
          ...operators.map((operator) => ({ id: operator.userId, label: label(operator.displayName, operator.email, "Operador") })),
        ]);
      } catch {
        if (alive) {
          setPeople([]);
          setPeopleError("No se pudo cargar la lista. Las sumás después, en Operadores.");
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [directory, userId, visible]);

  function close() {
    if (busy) {
      return;
    }
    setError("");
    onClose();
  }

  async function open(input: OpenBranchInput) {
    if (!branches || busy) {
      return;
    }
    setBusy(true);
    setError("");
    const result = await branches.open(input);
    if (result.ok) {
      // The app reloads the account's agencies and opens the branch.
      setName("");
      setChosen([]);
      setBusy(false);
      return;
    }
    setBusy(false);
    if (result.code === "name-taken" && !input.allowDuplicateName) {
      setAskName(input);
      return;
    }
    setError(result.problem);
  }

  if (!branches) {
    return null;
  }

  const submit = () => void open({ sourceAgencyId: sessionAgencyId, name, services, copySettings, people: chosen });

  return (
    <>
      <Dialog
        visible={visible}
        title={wide ? "Nueva sucursal" : "Sucursal"}
        onClose={close}
        onBack={onBack}
        wide={wide}
        maxWidth={760}
        footer={
          <View className="gap-3">
            <Feedback error={error} />
            <View className={wide ? "items-end" : ""}>
              <PrimaryButton label={busy ? "Abriendo…" : "Abrir sucursal"} onPress={submit} />
            </View>
          </View>
        }
      >
        {testAgency ? (
          <View className="flex-row items-center gap-2 self-start rounded-full bg-amber-soft px-3 py-1">
            <AdminStar size={14} />
            <Text className="text-[14px] font-semibold text-amber-ink">Prueba · solo la ves vos</Text>
          </View>
        ) : null}
        <View className={wide ? "flex-row items-start gap-6" : "gap-4"}>
          <View className={wide ? "min-w-0 flex-1 gap-4" : "gap-4"}>
            <Field label="Nombre">
              <TextField value={name} onChangeText={setName} placeholder="Ej.: Centro" accessibilityLabel="Nombre de la sucursal" />
            </Field>
            <Field label="Qué trabaja">
              <ChoiceChips options={branchServiceOptions} value={services} onChange={setServices} />
            </Field>
          </View>
          <View className={wide ? "min-w-0 flex-1 gap-4" : "gap-4"}>
            <Field label="Configuración">
              <ChoiceChips
                options={[
                  { id: "copy", label: `Copiar de ${agencyName}` },
                  { id: "empty", label: "Desde cero" },
                ]}
                value={copySettings ? "copy" : "empty"}
                onChange={(id) => setCopySettings(id === "copy")}
              />
              {copySettings ? (
                <Text className="mt-2 text-[15px] leading-5 text-muted">Hipódromos, porcentajes y juegos. Sin movimientos.</Text>
              ) : null}
            </Field>
            <Field label="Quiénes pasan">
              {people.length > 0 ? (
                <MultiChoiceChips options={people} values={chosen} onChange={setChosen} />
              ) : (
                <Text className="text-[15px] leading-5 text-muted">{peopleError || `No hay otras personas en ${agencyName}.`}</Text>
              )}
            </Field>
          </View>
        </View>
      </Dialog>
      <ConfirmDialog
        visible={askName !== null}
        title="Ya hay una agencia con ese nombre"
        confirmLabel="Continuar"
        onCancel={() => setAskName(null)}
        onConfirm={() => {
          const pending = askName;
          setAskName(null);
          if (pending) {
            void open({ ...pending, allowDuplicateName: true });
          }
        }}
      >
        <ConfirmNotice subject={askName?.name.trim() ?? ""}>
          <NoticeLine>Si es otra sucursal, podés abrirla igual.</NoticeLine>
          <NoticeLine>Si ya la abriste, cancelá y elegila en Tus agencias.</NoticeLine>
        </ConfirmNotice>
      </ConfirmDialog>
    </>
  );
}
