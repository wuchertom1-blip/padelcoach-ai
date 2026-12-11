import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { CENTER_COLORS, font, radius, space, touch, useColors, withAlpha, headingFont } from "../lib/theme";

export function Screen({ children, scroll = true, testID }: { children: ReactNode; scroll?: boolean; testID?: string }) {
  const c = useColors();
  const body = scroll ? (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, maxWidth: 820, width: "100%", alignSelf: "center" }} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    children
  );
  return (
    <SafeAreaView edges={["left", "right"]} style={{ flex: 1, backgroundColor: c.bg }} testID={testID}>
      {body}
    </SafeAreaView>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={{ color: c.text, fontSize: font.xxl, fontFamily: headingFont, letterSpacing: -0.3 }}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={{ color: c.text, fontSize: font.lg + 1, fontFamily: headingFont }}>{children}</Text>;
}

export function Body({ children, muted, style, testID }: { children: ReactNode; muted?: boolean; style?: object; testID?: string }) {
  const c = useColors();
  return <Text testID={testID} style={[{ color: muted ? c.textMuted : c.text, fontSize: font.md, lineHeight: 21 }, style]}>{children}</Text>;
}

export function Card({ children, style, onPress, testID }: { children: ReactNode; style?: ViewStyle; onPress?: () => void; testID?: string }) {
  const c = useColors();
  const s: ViewStyle = { backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg, gap: space.sm, borderWidth: 1, borderColor: c.border };
  if (onPress) {
    return (
      <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s, style, pressed && { opacity: 0.7 }]}>
        {children}
      </Pressable>
    );
  }
  return (
    <View testID={testID} style={[s, style]}>
      {children}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  loading,
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  loading?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  const bg = variant === "primary" ? c.primary : variant === "danger" ? withAlpha(c.danger, 0.15) : variant === "ghost" ? "transparent" : c.surfaceAlt;
  const fg = variant === "primary" ? c.primaryText : variant === "danger" ? c.danger : c.text;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touch,
        paddingHorizontal: space.lg,
        borderRadius: radius.md,
        backgroundColor: bg,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: font.md, fontWeight: "600" }}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, help, error, children }: { label: string; help?: string; error?: string | null; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={{ color: c.textMuted, fontSize: font.sm, fontWeight: "600" }}>{label}</Text>
      {children}
      {help ? <Text style={{ color: c.textMuted, fontSize: font.sm }}>{help}</Text> : null}
      {error ? <Text style={{ color: c.danger, fontSize: font.sm }}>{error}</Text> : null}
    </View>
  );
}

export function Input(props: TextInputProps) {
  const c = useColors();
  return (
    <TextInput
      placeholderTextColor={c.textMuted}
      {...props}
      style={[
        { minHeight: touch, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceAlt, color: c.text, paddingHorizontal: space.md, fontSize: font.md },
        props.style,
      ]}
    />
  );
}

export function Chip({ label, selected, onPress, color, testID }: { label: string; selected?: boolean; onPress?: () => void; color?: string; testID?: string }) {
  const c = useColors();
  const accent = color ?? c.primary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      aria-selected={Boolean(selected)}
      onPress={onPress}
      style={{
        minHeight: 40,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: selected ? accent : c.border,
        backgroundColor: selected ? withAlpha(accent, 0.18) : "transparent",
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
      }}
    >
      {color ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} /> : null}
      <Text style={{ color: c.text, fontSize: font.sm, fontWeight: selected ? "700" : "500" }}>{label}</Text>
    </Pressable>
  );
}

export function Segmented<T extends string>({ options, value, onChange, testID }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string }) {
  const c = useColors();
  return (
    <View testID={testID} style={{ flexDirection: "row", backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: 3 }}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          accessibilityRole="button"
          accessibilityState={{ selected: o.value === value }}
          onPress={() => onChange(o.value)}
          style={{ flex: 1, minHeight: 40, borderRadius: radius.sm, alignItems: "center", justifyContent: "center", backgroundColor: o.value === value ? c.surface : "transparent" }}
        >
          <Text style={{ color: o.value === value ? c.text : c.textMuted, fontWeight: "600", fontSize: font.sm }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
      {CENTER_COLORS.map((color) => (
        <Pressable
          key={color}
          accessibilityRole="button"
          accessibilityLabel={color}
          accessibilityState={{ selected: color === value }}
          onPress={() => onChange(color)}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: color, borderWidth: 3, borderColor: color === value ? c.text : "transparent" }}
        />
      ))}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }, style]}>{children}</View>;
}

export function Loading() {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.xxl, backgroundColor: c.bg }}>
      <ActivityIndicator color={c.primary} size="large" />
    </View>
  );
}

export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  const message = error instanceof Error ? error.message : t("common.error");
  const offline = message === "Failed to fetch" || message === "Network request failed";
  return (
    <Card>
      <Body>{offline ? t("errors.network") : message}</Body>
      {onRetry ? <Button title={t("common.retry")} variant="secondary" onPress={onRetry} /> : null}
    </Card>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <Card style={{ alignItems: "center", paddingVertical: space.xxl }}>
      <Body muted>{text}</Body>
    </Card>
  );
}

export const styles = StyleSheet.create({
  flex: { flex: 1 },
});

export function Checkbox({ label, checked, onChange, testID }: { label: string; checked: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: touch }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 6,
          borderWidth: 2,
          borderColor: checked ? c.primary : c.border,
          backgroundColor: checked ? c.primary : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? <Text style={{ color: c.primaryText, fontWeight: "900", fontSize: 14 }}>✓</Text> : null}
      </View>
      <Text style={{ color: c.text, fontSize: font.sm, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

/** Small colored status label. */
export function Badge({ label, tone = "muted" }: { label: string; tone?: "muted" | "success" | "warning" | "danger" }) {
  const c = useColors();
  const color = tone === "success" ? c.primary : tone === "warning" ? c.warning : tone === "danger" ? c.danger : c.textMuted;
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: withAlpha(color, 0.16) }}>
      <Text style={{ color, fontSize: font.sm, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}
