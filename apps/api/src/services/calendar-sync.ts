import { type CalendarTokens, SyncTokenExpiredError } from "@padelcoach/integrations";
import type { Deps } from "../context.js";
import { decrypt, encrypt } from "../crypto.js";
import { type Tx, asSystem, iso } from "../db.js";

const CALENDAR_ID = "primary";
const PROVIDER = "google_calendar";
/** Full sync window: personal events from 30 days ago to 6 months ahead. */
const PAST_DAYS = 30;
const FUTURE_DAYS = 183;

interface SyncState {
  syncToken?: string | null;
  channelId?: string;
  resourceId?: string;
  channelExpiresAt?: number;
  lastSyncAt?: string;
}

async function loadIntegration(tx: Tx, coachId: string) {
  const [row] = await tx`
    select id, status, encrypted_tokens, sync_state from integrations
    where coach_id = ${coachId} and provider = ${PROVIDER} and status = 'connected'`;
  return row ?? null;
}

async function freshTokens(deps: Deps, tx: Tx, coachId: string, encrypted: string): Promise<CalendarTokens> {
  let tokens = JSON.parse(decrypt(encrypted, deps.env.TOKEN_ENCRYPTION_KEY)) as CalendarTokens;
  if (tokens.expiresAt - Date.now() < 60_000) {
    tokens = await deps.calendar.refresh(tokens);
    await tx`
      update integrations set encrypted_tokens = ${encrypt(JSON.stringify(tokens), deps.env.TOKEN_ENCRYPTION_KEY)}, updated_at = now()
      where coach_id = ${coachId} and provider = ${PROVIDER}`;
  }
  return tokens;
}

export async function saveTokens(deps: Deps, coachId: string, tokens: CalendarTokens): Promise<void> {
  await asSystem(deps.sql, async (tx) => {
    await tx`
      insert into integrations (coach_id, provider, status, encrypted_tokens, sync_state, metadata)
      values (${coachId}, ${PROVIDER}, 'connected', ${encrypt(JSON.stringify(tokens), deps.env.TOKEN_ENCRYPTION_KEY)},
              '{}'::jsonb, ${tx.json({ provider: deps.calendar.id, calendarId: CALENDAR_ID })})
      on conflict (coach_id, provider) do update
        set status = 'connected', encrypted_tokens = excluded.encrypted_tokens, sync_state = '{}'::jsonb,
            metadata = excluded.metadata, updated_at = now()`;
  });
}

/**
 * Pulls personal events into external_events. Incremental with the sync token; full resync if it expired.
 * Events PadelCoach created for lessons, cancelled events and "free" (transparent) events never block time.
 */
export async function pullCalendar(deps: Deps, coachId: string): Promise<{ upserted: number; removed: number }> {
  return asSystem(deps.sql, async (tx) => {
    const integ = await loadIntegration(tx, coachId);
    if (!integ) return { upserted: 0, removed: 0 };
    const tokens = await freshTokens(deps, tx, coachId, integ.encryptedTokens as string);
    const state = (integ.syncState ?? {}) as SyncState;
    const provider = deps.calendar.id;

    let result;
    let full = !state.syncToken;
    try {
      result = await deps.calendar.listEvents(tokens, {
        calendarId: CALENDAR_ID,
        syncToken: state.syncToken ?? null,
        timeMin: new Date(Date.now() - PAST_DAYS * 86_400_000).toISOString(),
        timeMax: new Date(Date.now() + FUTURE_DAYS * 86_400_000).toISOString(),
      });
    } catch (e) {
      if (!(e instanceof SyncTokenExpiredError)) throw e;
      full = true;
      result = await deps.calendar.listEvents(tokens, {
        calendarId: CALENDAR_ID,
        timeMin: new Date(Date.now() - PAST_DAYS * 86_400_000).toISOString(),
        timeMax: new Date(Date.now() + FUTURE_DAYS * 86_400_000).toISOString(),
      });
    }

    if (full) await tx`delete from external_events where coach_id = ${coachId} and provider = ${provider}`;
    let upserted = 0;
    let removed = 0;
    for (const e of result.events) {
      const blocks = e.status !== "cancelled" && e.transparency === "opaque" && !e.lessonId;
      if (!blocks) {
        const del = await tx`
          delete from external_events
          where coach_id = ${coachId} and provider = ${provider} and calendar_id = ${CALENDAR_ID} and external_id = ${e.id}`;
        removed += del.count;
        continue;
      }
      await tx`
        insert into external_events (coach_id, provider, calendar_id, external_id, title, starts_at, ends_at, all_day, updated_at)
        values (${coachId}, ${provider}, ${CALENDAR_ID}, ${e.id}, ${e.title}, ${e.startsAt}, ${e.endsAt}, ${e.allDay}, now())
        on conflict (coach_id, provider, calendar_id, external_id) do update
          set title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
              all_day = excluded.all_day, updated_at = now()`;
      upserted++;
    }
    const next: SyncState = { ...state, syncToken: result.nextSyncToken, lastSyncAt: new Date().toISOString() };
    await tx`
      update integrations set sync_state = ${tx.json(next as never)}, updated_at = now()
      where coach_id = ${coachId} and provider = ${PROVIDER}`;
    return { upserted, removed };
  });
}

/** Mirrors one lesson into the coach's calendar (create, move or delete). Never fails the request. */
export async function syncLessonToCalendar(deps: Deps, coachId: string, lessonId: string): Promise<void> {
  try {
    await asSystem(deps.sql, async (tx) => {
      const integ = await loadIntegration(tx, coachId);
      if (!integ) return;
      const [lesson] = await tx`
        select l.id, l.starts_at, l.ends_at, l.status, l.calendar_event_id, c.name as center_name, c.address, st.name as session_name
        from lessons l join centers c on c.id = l.center_id join session_types st on st.id = l.session_type_id
        where l.id = ${lessonId} and l.coach_id = ${coachId}`;
      if (!lesson) return;
      const tokens = await freshTokens(deps, tx, coachId, integ.encryptedTokens as string);
      if (lesson.status === "cancelled") {
        if (lesson.calendarEventId) {
          await deps.calendar.deleteEvent(tokens, CALENDAR_ID, lesson.calendarEventId as string);
          await tx`update lessons set calendar_event_id = null where id = ${lessonId}`;
        }
        return;
      }
      const { id } = await deps.calendar.upsertEvent(tokens, CALENDAR_ID, {
        id: (lesson.calendarEventId as string | null) ?? null,
        lessonId,
        title: `🎾 ${lesson.sessionName as string} · ${lesson.centerName as string}`,
        location: (lesson.address as string) || (lesson.centerName as string),
        description: "Créé par PadelCoach AI",
        startsAt: iso(lesson.startsAt),
        endsAt: iso(lesson.endsAt),
      });
      if (id !== lesson.calendarEventId) await tx`update lessons set calendar_event_id = ${id} where id = ${lessonId}`;
    });
  } catch (e) {
    console.error(`[calendar] lesson ${lessonId} sync failed`, e);
  }
}

/** Starts Google push notifications to /webhooks/google-calendar. */
export async function startWatch(deps: Deps, coachId: string, channelToken: string): Promise<void> {
  await asSystem(deps.sql, async (tx) => {
    const integ = await loadIntegration(tx, coachId);
    if (!integ) return;
    const tokens = await freshTokens(deps, tx, coachId, integ.encryptedTokens as string);
    const channelId = crypto.randomUUID();
    const w = await deps.calendar.watch(tokens, CALENDAR_ID, {
      channelId,
      address: new URL("/webhooks/google-calendar", deps.env.API_PUBLIC_URL).toString(),
      token: channelToken,
    });
    const state = { ...((integ.syncState ?? {}) as SyncState), channelId: w.channelId, resourceId: w.resourceId, channelExpiresAt: w.expiresAt };
    await tx`
      update integrations set sync_state = ${tx.json(state as never)}, updated_at = now()
      where coach_id = ${coachId} and provider = ${PROVIDER}`;
  });
}
