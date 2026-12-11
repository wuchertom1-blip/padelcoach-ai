import { Alert, Platform } from "react-native";

/** Cross-platform confirmation (Alert is a no-op on react-native-web). */
export function confirm(message: string, okLabel = "OK", cancelLabel = "Annuler"): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(message) ?? true);
  return new Promise((resolve) =>
    Alert.alert("", message, [
      { text: cancelLabel, style: "cancel", onPress: () => resolve(false) },
      { text: okLabel, style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}
