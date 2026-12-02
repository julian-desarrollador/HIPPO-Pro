import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, Text, View } from "react-native";

import { usePalette } from "@/constants/palette";

/**
 * The star: something only an administrator account sees (it creates agencies,
 * manages the trash or answers questions). Owners and operators never see it,
 * so whatever has no star is what they see too.
 */
export function AdminStar({ size = 16 }: { size?: number }) {
  const palette = usePalette();
  return <Ionicons name="star" size={size} color={palette.amberInk} accessibilityLabel="Solo administración" />;
}

/** A menu button only an administrator account has. Same look as SecondaryButton, with the star. */
export function AdminButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="cursor-pointer flex-row items-center justify-center gap-2 rounded-[10px] border border-accent bg-card px-5 py-2.5"
    >
      <AdminStar />
      <Text className="text-[16px] font-semibold text-accent">{label}</Text>
    </Pressable>
  );
}

/** Says once what the star means, under the starred buttons. */
export function AdminNote() {
  return (
    <View className="flex-row items-start gap-2 rounded-[10px] bg-amber-soft px-3 py-2">
      <View className="pt-0.5">
        <AdminStar size={14} />
      </View>
      <Text className="min-w-0 flex-1 text-[15px] leading-5 text-amber-ink">
        Solo para tu cuenta. Los dueños y los operadores no lo ven: el resto del menú es igual al de ellos.
      </Text>
    </View>
  );
}
