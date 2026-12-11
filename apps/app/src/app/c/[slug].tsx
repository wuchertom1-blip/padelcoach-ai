import { cancellationTerms, formatEuros } from "@padelcoach/core";
import type { PublicCoachDto, StudentContact } from "@padelcoach/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Body, Button, Card, Checkbox, Chip, ErrorView, Field, H1, H2, Input, Loading, Row, Screen, Segmented } from "../../components/ui";
import { loadContact, openExternal, publicApi, randomKey, saveContact } from "../../lib/public";
import { space, useColors } from "../../lib/theme";

type Choice = { kind: "new"; centerId: string; startsAt: string } | { kind: "join"; centerId: string; startsAt: string; lessonId: string };

const emptyContact: StudentContact = { firstName: "", lastName: "", email: "", phone: "" };

/** Public booking page: /c/<coach-slug>. No account needed. */
export default function BookingPage() {
  const { t } = useTranslation();
  const c = useColors();
  const { slug, type: typeParam, day: dayParam } = useLocalSearchParams<{ slug: string; type?: string; day?: string }>();
  const coach = useQuery({ queryKey: ["public-coach", slug], queryFn: () => publicApi.publicCoach(slug) });

  const [typeId, setTypeId] = useState<string | null>(typeParam ?? null);
  const [centerId, setCenterId] = useState<string | null>(null);
  const zone = coach.data?.coach.timezone ?? "Europe/Paris";
  const [weekStart, setWeekStart] = useState(() => (dayParam ? DateTime.fromISO(dayParam) : DateTime.now()).setZone(zone).startOf("week"));
  const [choice, setChoice] = useState<Choice | null>(null);
  const [contact, setContact] = useState<StudentContact>(emptyContact);
  const [remember, setRemember] = useState(true);
  const [consent, setConsent] = useState(false);
  const [whatsapp, setWhatsapp] = useState(false);
  const [payChoice, setPayChoice] = useState<"in_app" | "on_site">("in_app");
  const [formError, setFormError] = useState<string | null>(null);
  const [waitlistDay, setWaitlistDay] = useState<string | null>(null);
  const idemKey = useRef(randomKey());

  useEffect(() => {
    loadContact().then((saved) => saved && setContact(saved));
  }, []);

  const data = coach.data;
  const types = data?.sessionTypes ?? [];
  const type = types.find((s) => s.id === typeId) ?? (types.length === 1 ? types[0] : undefined);
  const centersForType = useMemo(
    () => (data && type ? data.centers.filter((ce) => type.prices.some((p) => p.centerId === ce.id)) : []),
    [data, type],
  );
  const effectiveCenter = centersForType.length === 1 ? centersForType[0]!.id : centerId;

  const from = weekStart.toUTC().toISO()!;
  const to = weekStart.plus({ weeks: 1 }).toUTC().toISO()!;
  const slots = useQuery({
    queryKey: ["public-slots", slug, type?.id, effectiveCenter, from],
    queryFn: () => publicApi.publicSlots(slug, { from, to, sessionTypeId: type!.id, centerId: effectiveCenter ?? undefined }),
    enabled: Boolean(type),
  });

  // A new selection means a new booking attempt.
  useEffect(() => {
    idemKey.current = randomKey();
  }, [choice]);

  const book = useMutation({
    mutationFn: async () => {
      const center = data!.centers.find((ce) => ce.id === choice!.centerId)!;
      const res = await publicApi.publicBook(
        slug,
        {
          sessionTypeId: type!.id,
          centerId: choice!.centerId,
          startsAt: choice!.startsAt,
          lessonId: choice!.kind === "join" ? choice!.lessonId : undefined,
          student: contact,
          paymentChoice: center.paymentRule === "student_choice" ? payChoice : undefined,
          consent: true,
          whatsappConsent: whatsapp,
        },
        idemKey.current,
      );
      await saveContact(remember ? contact : null);
      return res;
    },
    onSuccess: async (res) => {
      if (res.checkoutUrl) await openExternal(res.checkoutUrl);
      router.replace(`/b/${encodeURIComponent(res.manageToken)}${res.checkoutUrl ? "?paying=1" : ""}` as never);
    },
  });

  const waitlist = useMutation({
    mutationFn: (day: string) =>
      publicApi.joinWaitlist(slug, { sessionTypeId: type!.id, centerId: effectiveCenter ?? null, day, student: contact, consent: true }),
  });

  if (coach.isLoading) return <Loading />;
  if (coach.error || !data) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("booking.title") }} />
        <Body muted>{t("booking.notFound")}</Body>
      </Screen>
    );
  }

  const priceAt = (cid: string) => type?.prices.find((p) => p.centerId === cid)?.priceCents ?? 0;
  const priceRange = (s: PublicCoachDto["sessionTypes"][number]) => {
    const ps = s.prices.map((p) => p.priceCents);
    const min = Math.min(...ps);
    const max = Math.max(...ps);
    return min === max ? formatEuros(min) : `${formatEuros(min)} – ${formatEuros(max)}`;
  };

  // Group slots and joinable lessons by local day.
  const days: DateTime[] = Array.from({ length: 7 }, (_, i) => weekStart.plus({ days: i }));
  const byDay = new Map<string, { new: { centerId: string; startsAt: string }[]; join: NonNullable<typeof slots.data>["lessons"] }>();
  for (const d of days) byDay.set(d.toISODate()!, { new: [], join: [] });
  for (const s of slots.data?.slots ?? []) byDay.get(DateTime.fromISO(s.startsAt).setZone(zone).toISODate()!)?.new.push(s);
  for (const l of slots.data?.lessons ?? []) byDay.get(DateTime.fromISO(l.startsAt).setZone(zone).toISODate()!)?.join.push(l);

  const centerName = (id: string) => data.centers.find((ce) => ce.id === id)?.name ?? "";
  const centerColor = (id: string) => data.centers.find((ce) => ce.id === id)?.color;
  const chosenCenter = choice ? data.centers.find((ce) => ce.id === choice.centerId) : undefined;
  const online =
    chosenCenter && data.coach.onlinePayment && (chosenCenter.paymentRule === "in_app" || (chosenCenter.paymentRule === "student_choice" && payChoice === "in_app"));
  const contactOk = contact.firstName.trim() && contact.lastName.trim() && /\S+@\S+\.\S+/.test(contact.email) && contact.phone.replace(/\D/g, "").length >= 8;

  const submit = () => {
    if (!contactOk) return setFormError(t("booking.required"));
    if (!consent) return setFormError(t("booking.consentRequired"));
    setFormError(null);
    book.mutate();
  };

  const canGoBack = weekStart > DateTime.now().setZone(zone).startOf("week");
  const horizonEnd = DateTime.now().plus({ days: data.coach.bookingHorizonDays });

  return (
    <Screen testID="booking-page">
      <Stack.Screen options={{ title: data.coach.displayName }} />
      <View style={{ gap: space.xs }}>
        <H1>{t("booking.title")}</H1>
        <Body muted>{t("booking.with", { name: data.coach.displayName })}</Body>
      </View>

      <Card>
        <H2>{t("booking.step.session")}</H2>
        {types.map((s) => (
          <Card
            key={s.id}
            testID={`session-${s.name}`}
            onPress={() => {
              setTypeId(s.id);
              setChoice(null);
              setCenterId(null);
            }}
            style={{ borderColor: type?.id === s.id ? c.primary : c.border, borderWidth: type?.id === s.id ? 2 : 1 }}
          >
            <Row style={{ justifyContent: "space-between" }}>
              <Body style={{ fontWeight: "700" }}>{s.name}</Body>
              <Body>{priceRange(s)}</Body>
            </Row>
            <Body muted>
              {t("booking.duration", { minutes: s.durationMinutes })}
              {s.maxStudents > 1 ? ` · ${t("booking.groupInfo", { min: s.minStudents, max: s.maxStudents })}` : ""}
              {s.level ? ` · ${s.level}` : ""}
            </Body>
            {s.description ? <Body muted>{s.description}</Body> : null}
          </Card>
        ))}
      </Card>

      {type && centersForType.length > 1 ? (
        <Card>
          <H2>{t("booking.step.center")}</H2>
          <Row>
            <Chip label={t("booking.anyCenter")} selected={!centerId} onPress={() => setCenterId(null)} />
            {centersForType.map((ce) => (
              <Chip
                key={ce.id}
                testID={`center-${ce.name}`}
                label={`${ce.name} · ${formatEuros(priceAt(ce.id))}`}
                color={ce.color}
                selected={centerId === ce.id}
                onPress={() => {
                  setCenterId(ce.id);
                  setChoice(null);
                }}
              />
            ))}
          </Row>
        </Card>
      ) : null}

      {type ? (
        <Card>
          <H2>{t("booking.step.slot")}</H2>
          <Row style={{ justifyContent: "space-between" }}>
            <Button title="‹" variant="secondary" disabled={!canGoBack} onPress={() => setWeekStart(weekStart.minus({ weeks: 1 }))} />
            <Body style={{ fontWeight: "600" }}>{t("booking.week", { date: weekStart.setLocale("fr").toFormat("d LLLL") })}</Body>
            <Button
              testID="next-week"
              title="›"
              variant="secondary"
              disabled={weekStart.plus({ weeks: 1 }) > horizonEnd}
              onPress={() => setWeekStart(weekStart.plus({ weeks: 1 }))}
            />
          </Row>
          {slots.isLoading ? <Loading /> : null}
          {slots.error ? <ErrorView error={slots.error} onRetry={() => slots.refetch()} /> : null}
          {slots.data && slots.data.slots.length + slots.data.lessons.length === 0 ? <Body muted>{t("booking.noSlots")}</Body> : null}
          {slots.data
            ? days.map((d) => {
                const k = d.toISODate()!;
                const entry = byDay.get(k)!;
                const past = d.endOf("day") < DateTime.now();
                if (past || d > horizonEnd) return null;
                const empty = entry.new.length + entry.join.length === 0;
                return (
                  <View key={k} style={{ gap: space.sm, paddingVertical: space.xs }} testID={`day-${k}`}>
                    <Body style={{ fontWeight: "700", textTransform: "capitalize" }}>{d.setLocale("fr").toFormat("cccc d LLLL")}</Body>
                    <Row>
                      {entry.join.map((l) => (
                        <Chip
                          key={l.lessonId}
                          testID={`join-${DateTime.fromISO(l.startsAt).setZone(zone).toFormat("HH:mm")}`}
                          label={`${DateTime.fromISO(l.startsAt).setZone(zone).toFormat("HH:mm")} · ${t("booking.joinGroup")} (${t("booking.seatsLeft", { count: l.seatsLeft })})`}
                          color={centerColor(l.centerId)}
                          selected={choice?.kind === "join" && choice.lessonId === l.lessonId}
                          onPress={() => setChoice({ kind: "join", centerId: l.centerId, startsAt: l.startsAt, lessonId: l.lessonId })}
                        />
                      ))}
                      {entry.new.map((s) => {
                        const hhmm = DateTime.fromISO(s.startsAt).setZone(zone).toFormat("HH:mm");
                        return (
                          <Chip
                            key={`${s.centerId}-${s.startsAt}`}
                            testID={`slot-${k}-${hhmm}`}
                            label={effectiveCenter ? hhmm : `${hhmm} · ${centerName(s.centerId)}`}
                            color={effectiveCenter ? undefined : centerColor(s.centerId)}
                            selected={choice?.kind === "new" && choice.startsAt === s.startsAt && choice.centerId === s.centerId}
                            onPress={() => setChoice({ kind: "new", centerId: s.centerId, startsAt: s.startsAt })}
                          />
                        );
                      })}
                    </Row>
                    {empty ? (
                      waitlist.isSuccess && waitlistDay === k ? (
                        <Body muted testID="waitlist-done">✓ {t("booking.waitlistDone", { day: d.setLocale("fr").toFormat("d LLLL") })}</Body>
                      ) : (
                        <Button
                          testID={`waitlist-${k}`}
                          variant="ghost"
                          title={t("booking.waitlistJoin", { day: d.setLocale("fr").toFormat("d LLLL") })}
                          onPress={() => {
                            if (!contactOk || !consent) {
                              setWaitlistDay(k);
                              setFormError(t("booking.required"));
                              return;
                            }
                            setWaitlistDay(k);
                            waitlist.mutate(k);
                          }}
                        />
                      )
                    ) : null}
                  </View>
                );
              })
            : null}
          {waitlist.error ? <ErrorView error={waitlist.error} /> : null}
        </Card>
      ) : null}

      {type ? (
        <Card>
          <H2>{t("booking.step.contact")}</H2>
          <Row style={{ alignItems: "flex-start" }}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Field label={t("booking.firstName")}>
                <Input testID="contact-first" value={contact.firstName} onChangeText={(v) => setContact({ ...contact, firstName: v })} autoComplete="given-name" />
              </Field>
            </View>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Field label={t("booking.lastName")}>
                <Input testID="contact-last" value={contact.lastName} onChangeText={(v) => setContact({ ...contact, lastName: v })} autoComplete="family-name" />
              </Field>
            </View>
          </Row>
          <Field label={t("booking.email")}>
            <Input
              testID="contact-email"
              value={contact.email}
              onChangeText={(v) => setContact({ ...contact, email: v.trim() })}
              autoCapitalize="none"
              inputMode="email"
              autoComplete="email"
            />
          </Field>
          <Field label={t("booking.phone")}>
            <Input testID="contact-phone" value={contact.phone} onChangeText={(v) => setContact({ ...contact, phone: v })} inputMode="tel" autoComplete="tel" />
          </Field>
          <Checkbox testID="consent" label={t("booking.consent")} checked={consent} onChange={setConsent} />
          <Checkbox label={t("booking.whatsappConsent")} checked={whatsapp} onChange={setWhatsapp} />
          <Checkbox label={t("booking.remember")} checked={remember} onChange={setRemember} />
        </Card>
      ) : null}

      {choice && type && chosenCenter ? (
        <Card testID="booking-summary">
          <Body style={{ fontWeight: "700" }}>
            {t("booking.summary", {
              session: type.name,
              when: DateTime.fromISO(choice.startsAt).setZone(zone).setLocale("fr").toFormat("cccc d LLLL 'à' HH'h'mm"),
              center: chosenCenter.name,
              price: formatEuros(priceAt(chosenCenter.id)),
            })}
          </Body>
          {chosenCenter.paymentRule === "student_choice" && data.coach.onlinePayment ? (
            <Field label={t("booking.payHow")}>
              <Segmented
                value={payChoice}
                onChange={setPayChoice}
                options={[
                  { value: "in_app", label: t("booking.payOnline") },
                  { value: "on_site", label: t("booking.payOnSite") },
                ]}
              />
            </Field>
          ) : (
            <Body muted>{online ? t("booking.payRuleOnline") : t("booking.payRuleOnSite")}</Body>
          )}
          {choice && !cancellationTerms(choice.startsAt, new Date().toISOString(), data.coach.cancelFreeHours).free ? (
            <Body testID="late-booking-warning" style={{ color: c.warning, fontWeight: "600" }}>
              {t("booking.cancelTermsLate", { hours: data.coach.cancelFreeHours })}
            </Body>
          ) : (
            <Body muted>{t("booking.cancelTerms", { hours: data.coach.cancelFreeHours })}</Body>
          )}
          {formError ? <Body style={{ color: c.danger }}>{formError}</Body> : null}
          {book.error ? <ErrorView error={book.error} /> : null}
          <Button testID="confirm-booking" title={online ? t("booking.confirmPay") : t("booking.confirm")} onPress={submit} loading={book.isPending} />
        </Card>
      ) : formError && waitlistDay ? (
        <Body style={{ color: c.danger }}>{formError}</Body>
      ) : null}
    </Screen>
  );
}
