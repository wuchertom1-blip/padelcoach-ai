import { z } from "zod";

/** Shared request/response contracts between the API, the app and (later) the AI agents. */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format HH:mm");
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format YYYY-MM-DD");
const isoDateTime = z.string().datetime({ offset: true });
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const paymentRuleSchema = z.enum(["in_app", "on_site", "student_choice"]);
export type PaymentRule = z.infer<typeof paymentRuleSchema>;

export const bookingPlatformSchema = z.enum(["playtomic", "other", "none"]);

export const centerInputSchema = z.object({
  name: z.string().min(1).max(120),
  address: z.string().max(300).default(""),
  courtCount: z.number().int().min(1).max(50).default(1),
  color: hexColor.default("#22c55e"),
  timezone: z.string().min(1).default("Europe/Paris"),
  bookingPlatform: bookingPlatformSchema.default("none"),
  contactEmail: z.string().email().nullable().default(null),
  contactPhone: z.string().max(40).nullable().default(null),
  contactWhatsapp: z.string().max(40).nullable().default(null),
  paymentRule: paymentRuleSchema.default("on_site"),
});
export type CenterInput = z.infer<typeof centerInputSchema>;
export const centerPatchSchema = centerInputSchema.partial();

export const centerSchema = centerInputSchema.extend({ id: z.string().uuid() });
export type Center = z.infer<typeof centerSchema>;

export const travelTimeSchema = z.object({
  centerAId: z.string().uuid(),
  centerBId: z.string().uuid(),
  minutes: z.number().int().min(0).max(240),
});

export const sessionTypeInputSchema = z
  .object({
    name: z.string().min(1).max(120),
    durationMinutes: z.number().int().min(15).max(600),
    minStudents: z.number().int().min(1).max(20).default(1),
    maxStudents: z.number().int().min(1).max(20).default(1),
    level: z.string().max(60).nullable().default(null),
    description: z.string().max(2000).default(""),
    color: hexColor.nullable().default(null),
    confirmHoursBefore: z.number().int().min(0).max(168).default(24),
    /** Price per center in euro cents. Centers missing here do not offer the session. */
    prices: z.array(z.object({ centerId: z.string().uuid(), priceCents: z.number().int().min(0) })).default([]),
  })
  .refine((v) => v.maxStudents >= v.minStudents, { message: "maxStudents < minStudents", path: ["maxStudents"] });
export type SessionTypeInput = z.infer<typeof sessionTypeInputSchema>;

export const availabilityRuleInputSchema = z
  .object({
    centerId: z.string().uuid(),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1),
    startTime: hhmm,
    endTime: hhmm,
    validFrom: ymd,
    validUntil: ymd.nullable().default(null),
    intervalWeeks: z.number().int().min(1).max(8).default(1),
    sessionTypeIds: z.array(z.string().uuid()).nullable().default(null),
  })
  .refine((v) => v.endTime > v.startTime, { message: "endTime doit être après startTime", path: ["endTime"] })
  .refine((v) => !v.validUntil || v.validUntil >= v.validFrom, { message: "validUntil < validFrom", path: ["validUntil"] });
export type AvailabilityRuleInput = z.infer<typeof availabilityRuleInputSchema>;

export const availabilityExceptionInputSchema = z
  .object({
    kind: z.enum(["closed", "extra"]),
    centerId: z.string().uuid().nullable().default(null),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    reason: z.string().max(200).default(""),
  })
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: "endsAt <= startsAt", path: ["endsAt"] })
  .refine((v) => v.kind === "closed" || v.centerId !== null, { message: "centerId requis pour une dispo ponctuelle", path: ["centerId"] });

export const lessonInputSchema = z
  .object({
    centerId: z.string().uuid(),
    sessionTypeId: z.string().uuid(),
    startsAt: isoDateTime,
    endsAt: isoDateTime.optional(),
    courtId: z.string().uuid().nullable().default(null),
    notes: z.string().max(2000).default(""),
  });

export const rangeQuerySchema = z
  .object({ from: isoDateTime, to: isoDateTime })
  .refine((v) => Date.parse(v.to) > Date.parse(v.from), { message: "to <= from" })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 93 * 86_400_000, { message: "Plage max 93 jours" });

export const slotsQuerySchema = z.object({
  from: isoDateTime,
  to: isoDateTime,
  sessionTypeId: z.string().uuid(),
  centerId: z.string().uuid().optional(),
});

const studentContactSchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().regex(/^\+?[0-9 .-]{8,20}$/, "Numéro invalide"),
});

export const publicBookingSchema = z
  .object({
    sessionTypeId: z.string().uuid(),
    centerId: z.string().uuid(),
    startsAt: isoDateTime,
    /** Set to join an existing group lesson. */
    lessonId: z.string().uuid().optional(),
    student: studentContactSchema,
    paymentChoice: z.enum(["in_app", "on_site"]).optional(),
    /** RGPD: the student agrees to share these details with the coach. */
    consent: z.literal(true, { message: "Accord requis" }),
    whatsappConsent: z.boolean().default(false),
  });
export type PublicBookingInput = z.infer<typeof publicBookingSchema>;

export const waitlistInputSchema = z.object({
  sessionTypeId: z.string().uuid(),
  centerId: z.string().uuid().nullable().default(null),
  day: ymd,
  student: studentContactSchema,
  consent: z.literal(true, { message: "Accord requis" }),
});
