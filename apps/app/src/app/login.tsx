import * as Linking from "expo-linking";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Body, Button, Card, ErrorView, Field, H1, Input, Screen } from "../components/ui";
import { useAuth } from "../lib/auth";
import { config } from "../lib/config";
import { space } from "../lib/theme";

export default function LoginScreen() {
  const { t } = useTranslation();
  const auth = useAuth();
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="login-screen">
      <View style={{ gap: space.sm, marginTop: space.xxl }}>
        <H1>🎾 {t("auth.title")}</H1>
        <Body muted>{t("auth.subtitle")}</Body>
      </View>
      <Card>
        {mode === "email" ? (
          <>
            <Field label={t("auth.email")}>
              <Input value={email} onChangeText={setEmail} inputMode="email" autoCapitalize="none" autoComplete="email" placeholder="coach@exemple.fr" />
            </Field>
            {sent ? <Body>{t("auth.linkSent")}</Body> : null}
            <Button title={t("auth.sendLink")} loading={busy} onPress={() => run(async () => { await auth.signInWithEmail(email.trim(), Linking.createURL("/")); setSent(true); })} />
            <Button title={t("auth.usePhone")} variant="ghost" onPress={() => setMode("phone")} />
          </>
        ) : (
          <>
            <Field label={t("auth.phone")}>
              <Input value={phone} onChangeText={setPhone} inputMode="tel" autoComplete="tel" placeholder="+33 6 12 34 56 78" />
            </Field>
            {sent ? (
              <Field label={t("auth.code")}>
                <Input value={code} onChangeText={setCode} inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
              </Field>
            ) : null}
            {sent ? (
              <Button title={t("auth.verify")} loading={busy} onPress={() => run(() => auth.verifyPhone(phone.replace(/\s/g, ""), code))} />
            ) : (
              <Button title={t("auth.sendCode")} loading={busy} onPress={() => run(async () => { await auth.signInWithPhone(phone.replace(/\s/g, "")); setSent(true); })} />
            )}
            <Button title={t("auth.useEmail")} variant="ghost" onPress={() => { setMode("email"); setSent(false); }} />
          </>
        )}
        {error ? <ErrorView error={error} /> : null}
      </Card>
      {config.authMode === "dev" ? <Button testID="demo-login" title={t("auth.demo")} variant="secondary" onPress={() => run(auth.signInDemo)} /> : null}
    </Screen>
  );
}
