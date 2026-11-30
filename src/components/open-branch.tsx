import { useEffect, useState } from "react";
import { Text, View } from "react-native";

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
  const { agencyName, agencyMode, sessionAgencyId, userId } = useLedger();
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
          setPeopleError("No se pudo cargar la lista de personas. Podés sumarlas después, desde Operadores.");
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

  return (
    <>
      <Dialog visible={visible} title="Sucursal" onClose={close} onBack={onBack}>
        <View className="gap-4">
          <Text className="text-[17px] leading-6 text-ink">
            La sucursal es otra agencia tuya: su propia carga, depósitos, gastos y caja. Desde tu cuenta pasás de una a otra y ves las dos juntas en Mis sucursales.
          </Text>
          <Field label="Nombre de la sucursal">
            <TextField value={name} onChangeText={setName} placeholder={`${agencyName} Centro`} accessibilityLabel="Nombre de la sucursal" />
          </Field>
          <Field label="Qué trabaja">
            <ChoiceChips options={branchServiceOptions} value={services} onChange={setServices} />
          </Field>
          <Field label={`Configuración de ${agencyName}`}>
            <ChoiceChips
              options={[
                { id: "copy", label: "Copiarla" },
                { id: "empty", label: "Empezar de cero" },
              ]}
              value={copySettings ? "copy" : "empty"}
              onChange={(id) => setCopySettings(id === "copy")}
            />
            <Text className="mt-2 text-[15px] leading-5 text-muted">
              {copySettings
                ? "Copia hipódromos, porcentajes, juegos y categorías de gastos. No copia movimientos ni saldos."
                : "Arranca vacía, como una agencia nueva."}
            </Text>
          </Field>
          <Field label="¿Quiénes pasan a la sucursal?">
            {people.length > 0 ? (
              <MultiChoiceChips options={people} values={chosen} onChange={setChosen} />
            ) : (
              <Text className="text-[15px] leading-5 text-muted">
                {peopleError || "En esta agencia no hay otras personas. Las sumás después, desde Operadores."}
              </Text>
            )}
            {people.length > 0 ? (
              <Text className="mt-2 text-[15px] leading-5 text-muted">
                Tocá a quienes también trabajan en la sucursal. Entran con la misma cuenta y el mismo rol. Vos entrás como dueño.
              </Text>
            ) : null}
          </Field>
          <Text className="text-[15px] leading-5 text-muted">Las cuentas corrientes son de cada sucursal.</Text>
          <PrimaryButton
            label={busy ? "Abriendo…" : "Abrir sucursal"}
            onPress={() =>
              void open({ sourceAgencyId: sessionAgencyId, name, services, copySettings, people: chosen })
            }
          />
          <Feedback error={error} />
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
