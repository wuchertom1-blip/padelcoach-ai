/**
 * Court booking, by level (configurable per center):
 *  - club_provided: the club gives the court (coach–club agreement), nothing to do;
 *  - notify_club: the club gets an email / WhatsApp with a one-click "court booked" link;
 *  - playtomic_assist: the app opens Playtomic on the club and keeps a "court to book" task;
 *  - api: an official partner API (Playtomic Connect or a club software), when access is granted.
 * No scraping or unofficial automation of Playtomic.
 */
export type CourtMode = "club_provided" | "notify_club" | "playtomic_assist" | "api";

export interface CourtRequest {
  centerName: string;
  startsAt: string;
  endsAt: string;
  players: number;
  coachName: string;
}

export interface CourtBookingProvider {
  readonly id: string;
  /** Returns the external reservation id when the court is booked through an API. */
  book(req: CourtRequest & { externalClubId: string }): Promise<{ reference: string }>;
}

/** Placeholder until the coach's club grants API access (Playtomic Connect partner programme). */
export class UnavailableCourtProvider implements CourtBookingProvider {
  readonly id = "unavailable";
  async book(): Promise<{ reference: string }> {
    throw new Error("Réservation automatique non disponible : accès partenaire Playtomic Connect requis");
  }
}

/**
 * Link that opens the club on Playtomic (app if installed, else web). Playtomic has no public deep-link
 * format for a date, so the coach's club page is used when known, otherwise a search on the club name.
 */
export function playtomicLink(center: { name: string; playtomicUrl?: string | null }): string {
  if (center.playtomicUrl && /^https:\/\/([a-z0-9-]+\.)*playtomic\.(io|com)\//i.test(center.playtomicUrl)) return center.playtomicUrl;
  return `https://playtomic.io/search?q=${encodeURIComponent(center.name)}`;
}
