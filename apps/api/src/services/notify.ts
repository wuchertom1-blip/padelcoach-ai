import { formatEuros } from "@padelcoach/core";
import { DateTime } from "luxon";
import type { Deps } from "../context.js";
import { asSystem } from "../db.js";

/**
 * Outbound emails. Every message goes through outbound_messages first: the unique dedupe_key
 * makes reminders and notifications idempotent even if a job runs twice or two instances race.
 * Texts are French for now (the only launch market); move them to @padelcoach/i18n with the first other locale.
 */

export interface LessonInfo {
  coachName: string;
  sessionName: string;
  centerName: string;
  centerAddress: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  priceCents: number;
}

export function formatWhen(startsAt: string, timezone: string): string {
  return DateTime.fromISO(startsAt, { zone: timezone }).setLocale("fr").toFormat("cccc d LLLL 'à' HH'h'mm");
}

export function manageUrl(deps: Deps, token: string): string {
  return `${deps.env.APP_PUBLIC_URL}/b/${encodeURIComponent(token)}`;
}

/** iCalendar (RFC 5545) for one lesson, attached to confirmations and served at /public/bookings/:token/ics. */
export function lessonIcs(uid: string, l: LessonInfo, cancelled = false): string {
  const fmt = (v: string) => DateTime.fromISO(v, { zone: "utc" }).toFormat("yyyyLLdd'T'HHmmss'Z'");
  const esc = (v: string) => v.replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PadelCoach AI//FR",
    `METHOD:${cancelled ? "CANCEL" : "PUBLISH"}`,
    "BEGIN:VEVENT",
    `UID:${uid}@padelcoach.app`,
    `DTSTAMP:${fmt(new Date().toISOString())}`,
    `DTSTART:${fmt(l.startsAt)}`,
    `DTEND:${fmt(l.endsAt)}`,
    `SUMMARY:${esc(`${l.sessionName} · ${l.coachName}`)}`,
    `LOCATION:${esc([l.centerName, l.centerAddress].filter(Boolean).join(", "))}`,
    `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

type Kind =
  | "booking_confirmed"
  | "booking_pending_payment"
  | "booking_cancelled"
  | "lesson_cancelled"
  | "lesson_confirmed"
  | "reminder_24h"
  | "reminder_2h"
  | "waitlist_slot"
  | "payment_received"
  | "coach_new_booking"
  | "coach_cancellation"
  | "note_shared"
  | "lesson_moved"
  | "payment_request"
  | "coach_tip"
  | "coach_alert"
  | "court_request"
  | "automation_message";

export function compose(
  kind: Kind,
  l: LessonInfo,
  extra: {
    firstName?: string;
    manageUrl?: string;
    payUrl?: string;
    late?: boolean;
    refunded?: boolean;
    reason?: string;
    studentName?: string;
    bookUrl?: string;
    previousStartsAt?: string;
    message?: string;
  } = {},
): { subject: string; text: string } {
  const when = formatWhen(l.startsAt, l.timezone);
  const hello = extra.firstName ? `Bonjour ${extra.firstName},` : "Bonjour,";
  const where = [l.centerName, l.centerAddress].filter(Boolean).join(", ");
  const manage = extra.manageUrl ? `\n\nGérer ou annuler ta réservation : ${extra.manageUrl}` : "";
  const sign = `\n\n${l.coachName} · via PadelCoach AI`;
  switch (kind) {
    case "booking_confirmed":
      return {
        subject: `Réservation confirmée : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nTon cours « ${l.sessionName} » est réservé ${when} à ${where}.\nPrix : ${formatEuros(l.priceCents)}.${manage}${sign}`,
      };
    case "booking_pending_payment":
      return {
        subject: `Finalise ton paiement : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nTon créneau ${when} est bloqué pendant quelques minutes. Paie en ligne pour le confirmer : ${extra.payUrl}${manage}${sign}`,
      };
    case "booking_cancelled":
      return {
        subject: `Réservation annulée : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nTa réservation ${when} est annulée.${
          extra.refunded ? " Ton paiement va être remboursé (sous 5 à 10 jours)." : ""
        }${extra.late ? " L'annulation est tardive : le cours reste dû selon les conditions du coach." : ""}${sign}`,
      };
    case "lesson_cancelled":
      return {
        subject: `Cours annulé : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nLe cours « ${l.sessionName} » prévu ${when} à ${where} est annulé${extra.reason ? ` (${extra.reason})` : ""}.${
          extra.refunded ? " Ton paiement va être remboursé (sous 5 à 10 jours)." : ""
        }\nTu peux réserver un autre créneau quand tu veux.${extra.bookUrl ? ` ${extra.bookUrl}` : ""}${sign}`,
      };
    case "lesson_confirmed":
      return {
        subject: `C'est confirmé : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nIl y a assez d'inscrits : le cours « ${l.sessionName} » ${when} à ${where} est confirmé.${manage}${sign}`,
      };
    case "reminder_24h":
    case "reminder_2h":
      return {
        subject: `Rappel : ${l.sessionName} ${kind === "reminder_2h" ? "dans 2 heures" : "demain"}`,
        text: `${hello}\n\nPetit rappel : « ${l.sessionName} » ${when} à ${where}.${manage}${sign}`,
      };
    case "waitlist_slot":
      return {
        subject: `Une place s'est libérée le ${DateTime.fromISO(l.startsAt, { zone: l.timezone }).setLocale("fr").toFormat("d LLLL")}`,
        text: `${hello}\n\nUne place s'est libérée ${when} (${l.sessionName}, ${where}). Premier arrivé, premier servi : ${extra.bookUrl}${sign}`,
      };
    case "payment_received":
      return {
        subject: `Paiement reçu : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nNous avons bien reçu ton paiement de ${formatEuros(l.priceCents)}. Ton cours ${when} à ${where} est confirmé.${manage}${sign}`,
      };
    case "coach_new_booking":
      return {
        subject: `Nouvelle réservation : ${extra.studentName}, ${when}`,
        text: `${extra.studentName} a réservé « ${l.sessionName} » ${when} à ${l.centerName}.`,
      };
    case "note_shared":
      return {
        subject: `${l.coachName} t'a laissé un retour sur ton cours`,
        text: `${hello}\n\nTon coach a partagé son retour sur le cours « ${l.sessionName} » du ${when}.\nLis-le ici : ${extra.manageUrl}${sign}`,
      };
    case "lesson_moved":
      return {
        subject: `Cours déplacé : ${l.sessionName}, ${when}`,
        text: `${hello}\n\nTon cours « ${l.sessionName} »${
          extra.previousStartsAt ? ` prévu ${formatWhen(extra.previousStartsAt, l.timezone)}` : ""
        } est déplacé ${when} à ${where}.\nSi ce nouvel horaire ne te convient pas, réponds à ton coach ou annule depuis ton lien.${manage}${sign}`,
      };
    case "payment_request":
      return {
        subject: `Paiement en attente : ${l.sessionName}, ${formatWhen(l.startsAt, l.timezone)}`,
        text: `${hello}\n\nIl reste ${formatEuros(l.priceCents)} à régler pour le cours « ${l.sessionName} » ${when}.\nTu peux payer ici : ${extra.manageUrl}${sign}`,
      };
    case "court_request":
      return {
        subject: `Demande de terrain : ${when}`,
        text: `Bonjour,\n\n${l.coachName} souhaite réserver un terrain ${when} (${l.sessionName}, ${extra.reason ?? ""}).\nUne fois le terrain réservé, confirmez en un clic : ${extra.manageUrl}\n\nMerci !${sign}`,
      };
    case "automation_message":
    case "coach_alert":
      return { subject: extra.reason ?? "PadelCoach", text: extra.message ?? "" };
    case "coach_tip":
      return {
        subject: `Un conseil de ${l.coachName}`,
        text: `${hello}\n\n${extra.message}${sign}`,
      };
    case "coach_cancellation":
      return {
        subject: `Annulation : ${extra.studentName}, ${when}`,
        text: `${extra.studentName} a annulé « ${l.sessionName} » ${when} à ${l.centerName}${extra.late ? " (annulation tardive, cours dû)" : ""}.`,
      };
  }
}

/** Sends once per dedupe key. Returns false when the message was already sent. */
export async function sendEmail(
  deps: Deps,
  msg: { coachId: string; kind: Kind; to: string; subject: string; text: string; dedupeKey?: string; ics?: string },
): Promise<boolean> {
  const id = await asSystem(deps.sql, async (tx) => {
    const [row] = await tx`
      insert into outbound_messages (coach_id, channel, kind, dedupe_key, recipient, subject, body)
      values (${msg.coachId}, 'email', ${msg.kind}, ${msg.dedupeKey ?? null}, ${msg.to}, ${msg.subject}, ${msg.text})
      on conflict (dedupe_key) do nothing returning id`;
    return (row?.id as string | undefined) ?? null;
  });
  if (!id) return false;
  try {
    const res = await deps.email.send({
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      attachments: msg.ics ? [{ filename: "cours.ics", content: msg.ics, contentType: "text/calendar; charset=utf-8" }] : undefined,
    });
    await deps.sql`update outbound_messages set provider_id = ${res.id} where id = ${id}`;
  } catch (err) {
    console.error("email failed", err);
    await deps.sql`update outbound_messages set status = 'failed', error = ${String(err).slice(0, 500)} where id = ${id}`;
  }
  return true;
}
