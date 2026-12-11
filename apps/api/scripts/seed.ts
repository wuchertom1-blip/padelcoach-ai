/**
 * Demo data: 1 coach, 2 centers, 3 session types, 15 students, 3 months of lesson history + upcoming lessons.
 * Idempotent: wipes the demo coach and recreates it. Dates are relative to today.
 *
 *   DATABASE_URL=… pnpm db:seed
 */
import { fileURLToPath } from "node:url";
import { AGENT_TEMPLATES, AUTOMATION_TEMPLATES } from "@padelcoach/core";
import { DateTime } from "luxon";
import postgres from "postgres";

export const DEMO_USER_ID = "00000000-0000-4000-8000-00000000c0ac";
export const DEMO_EMAIL = "coach@demo.padelcoach.app";

const STUDENTS: [string, string, number, "right" | "left", "drive" | "backhand"][] = [
  ["Léa", "Martin", 3.2, "right", "drive"],
  ["Hugo", "Bernard", 4.1, "right", "backhand"],
  ["Thomas", "Petit", 2.5, "right", "drive"],
  ["Marie", "Durand", 2.8, "left", "backhand"],
  ["Lucas", "Moreau", 5.0, "right", "backhand"],
  ["Camille", "Laurent", 1.9, "right", "drive"],
  ["Nathan", "Simon", 3.6, "right", "drive"],
  ["Chloé", "Michel", 2.2, "left", "drive"],
  ["Julien", "Lefebvre", 4.4, "right", "backhand"],
  ["Emma", "Leroy", 1.5, "right", "drive"],
  ["Antoine", "Roux", 3.0, "right", "backhand"],
  ["Sarah", "David", 2.6, "right", "drive"],
  ["Maxime", "Bertrand", 3.8, "left", "backhand"],
  ["Inès", "Morel", 2.0, "right", "drive"],
  ["Paul", "Fournier", 4.7, "right", "backhand"],
];

/** Small deterministic PRNG so the demo looks the same on every machine. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

export async function seed(url: string): Promise<void> {
  const sql = postgres(url, { onnotice: () => {}, max: 1 });
  const rand = rng(42);
  const zone = "Europe/Paris";
  try {
    await sql.begin(async (tx) => {
      await tx`delete from coaches where owner_id = ${DEMO_USER_ID}`;
      await tx`delete from students where email like '%@demo.padelcoach.app'`;
      await tx`
        insert into auth.users (id, email, raw_user_meta_data)
        values (${DEMO_USER_ID}, ${DEMO_EMAIL}, ${tx.json({ full_name: "Max Durand" })})
        on conflict (id) do nothing`;
      await tx`insert into profiles (id, full_name) values (${DEMO_USER_ID}, 'Max Durand') on conflict (id) do nothing`;

      const [coach] = await tx`
        insert into coaches (owner_id, display_name, slug, timezone, default_travel_minutes, min_notice_minutes, vat_status,
                             stripe_account_id, stripe_charges_enabled)
        values (${DEMO_USER_ID}, 'Coach Max', 'coach-max', ${zone}, 30, 120, 'franchise',
                -- Sandbox account: works with PAYMENT_PROVIDER=fake only. With real Stripe, onboard from the app.
                ${process.env.PAYMENT_PROVIDER === "stripe" ? null : "acct_fake_demo"}, ${process.env.PAYMENT_PROVIDER !== "stripe"}) returning id`;
      const coachId = coach!.id as string;
      await tx`update coaches set instagram_caption = '#padel #lyon #coursdepadel', brand_color = '#D9774B', subscription_status = 'active',
        billing_customer_id = 'cus_demo', billing_subscription_id = 'sub_demo', current_period_end = now() + interval '20 days' where id = ${coachId}`;

      const [lyon] = await tx`
        insert into centers (coach_id, name, address, court_count, color, booking_platform, contact_email, contact_whatsapp, payment_rule, court_mode)
        values (${coachId}, 'Padel Club Lyon', '12 rue du Padel, 69007 Lyon', 6, '#D9774B', 'playtomic',
                'accueil@padelclub-lyon.example', '+33600000001', 'in_app', 'playtomic_assist') returning id`;
      const [villeurbanne] = await tx`
        insert into centers (coach_id, name, address, court_count, color, booking_platform, contact_email, payment_rule, court_mode)
        values (${coachId}, 'Urban Padel Villeurbanne', '5 avenue des Sports, 69100 Villeurbanne', 4, '#6F8FB8', 'other',
                'contact@urbanpadel.example', 'on_site', 'notify_club') returning id`;
      const centerIds = [lyon!.id as string, villeurbanne!.id as string];
      for (const [i, id] of centerIds.entries()) {
        for (let n = 1; n <= (i === 0 ? 6 : 4); n++) {
          await tx`insert into courts (coach_id, center_id, name) values (${coachId}, ${id}, ${`Terrain ${n}`})`;
        }
      }
      const [a, b] = centerIds.sort();
      await tx`insert into center_travel_times (coach_id, center_a_id, center_b_id, minutes) values (${coachId}, ${a!}, ${b!}, 25)`;

      const sessionDefs = [
        { name: "Cours individuel 1h", duration: 60, min: 1, max: 1, color: "#D9774B", prices: [5000, 4500] },
        { name: "Collectif 4 joueurs 1h30", duration: 90, min: 3, max: 4, color: "#D4A246", prices: [2500, 2200] },
        { name: "Match coaché 1h30", duration: 90, min: 4, max: 4, color: "#6F8FB8", prices: [3000, 0] },
      ];
      const sessions: { id: string; duration: number; max: number; prices: number[] }[] = [];
      for (const s of sessionDefs) {
        const [row] = await tx`
          insert into session_types (coach_id, name, duration_minutes, min_students, max_students, color, description)
          values (${coachId}, ${s.name}, ${s.duration}, ${s.min}, ${s.max}, ${s.color}, '') returning id`;
        sessions.push({ id: row!.id as string, duration: s.duration, max: s.max, prices: s.prices });
        for (const [i, cents] of s.prices.entries()) {
          if (cents > 0) {
            await tx`insert into session_prices (coach_id, session_type_id, center_id, price_cents) values (${coachId}, ${row!.id as string}, ${[lyon!.id, villeurbanne!.id][i] as string}, ${cents})`;
          }
        }
      }

      const today = DateTime.now().setZone(zone).startOf("day");
      const validFrom = today.minus({ months: 3 }).toISODate()!;
      // Lyon: Mon, Wed, Fri 17:00–21:00 · Sat 09:00–12:00 ; Villeurbanne: Tue, Thu 18:00–21:30
      const rules = [
        { center: lyon!.id, weekdays: [1, 3, 5], start: "17:00", end: "21:00" },
        { center: lyon!.id, weekdays: [6], start: "09:00", end: "12:00" },
        { center: villeurbanne!.id, weekdays: [2, 4], start: "18:00", end: "21:30" },
      ];
      for (const r of rules) {
        await tx`
          insert into availability_rules (coach_id, center_id, weekdays, start_time, end_time, valid_from)
          values (${coachId}, ${r.center as string}, ${r.weekdays}::smallint[], ${r.start}, ${r.end}, ${validFrom})`;
      }
      // Holidays in two weeks.
      const holiday = today.plus({ weeks: 2 }).set({ weekday: 5 });
      await tx`
        insert into availability_exceptions (coach_id, kind, center_id, starts_at, ends_at, reason)
        values (${coachId}, 'closed', null, ${holiday.toISO()!}, ${holiday.plus({ days: 1 }).toISO()!}, 'Tournoi P250')`;

      const studentIds: string[] = [];
      for (const [first, last, level, hand, side] of STUDENTS) {
        const email = `${first.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()}.${last.toLowerCase()}@demo.padelcoach.app`;
        const [st] = await tx`
          insert into students (first_name, last_name, email, phone, level, dominant_hand, side)
          values (${first}, ${last}, ${email}, ${`+3361234${String(studentIds.length).padStart(4, "0")}`}, ${level}, ${hand}, ${side})
          returning id`;
        studentIds.push(st!.id as string);
        await tx`
          insert into coach_students (coach_id, student_id, goals, whatsapp_consent_at, level, dominant_hand, side)
          values (${coachId}, ${st!.id as string}, '', now(), ${level}, ${hand}, ${side})`;
      }

      // Lessons: 3 months back, 3 weeks ahead, inside the availability rules.
      let lessons = 0;
      for (let day = today.minus({ months: 3 }); day <= today.plus({ weeks: 3 }); day = day.plus({ days: 1 })) {
        if (day.hasSame(holiday, "day")) continue;
        const dayRules = rules.filter((r) => r.weekdays.includes(day.weekday));
        for (const r of dayRules) {
          const [sh, sm] = r.start.split(":").map(Number) as [number, number];
          const [eh, em] = r.end.split(":").map(Number) as [number, number];
          let cursor = day.set({ hour: sh, minute: sm });
          const end = day.set({ hour: eh, minute: em });
          while (cursor < end) {
            const pick = rand();
            const future = cursor > DateTime.now();
            // ~65 % of past capacity used, less in the future so there are free slots to show.
            if (pick > (future ? 0.55 : 0.35)) {
              cursor = cursor.plus({ minutes: 30 });
              continue;
            }
            const s = sessions[pick < 0.2 ? 1 : pick < 0.27 ? 2 : 0]!;
            const centerIndex = r.center === lyon!.id ? 0 : 1;
            if (s.prices[centerIndex] === 0) {
              cursor = cursor.plus({ minutes: 30 });
              continue;
            }
            const lessonEnd = cursor.plus({ minutes: s.duration });
            if (lessonEnd > end) break;
            const status = future ? "confirmed" : "completed";
            const [lesson] = await tx`
              insert into lessons (coach_id, center_id, session_type_id, starts_at, ends_at, status, court_status)
              values (${coachId}, ${r.center as string}, ${s.id}, ${cursor.toISO()!}, ${lessonEnd.toISO()!}, ${status},
                      ${future && rand() < 0.3 ? "to_book" : "booked"})
              returning id`;
            lessons++;
            const seats = s.max === 1 ? 1 : 3 + Math.floor(rand() * 2);
            const chosen = new Set<string>();
            // The last two students stopped coming 6 weeks ago (they show up in "à relancer").
            const pool = cursor < today.minus({ days: 45 }) ? studentIds : studentIds.slice(0, -2);
            while (chosen.size < Math.min(seats, pool.length)) chosen.add(pool[Math.floor(rand() * pool.length)]!);
            for (const studentId of chosen) {
              const paid = !future && rand() < 0.9;
              const [booking] = await tx`
                insert into bookings (coach_id, lesson_id, student_id, status, payment_mode, payment_status, price_cents)
                values (${coachId}, ${lesson!.id as string}, ${studentId},
                        ${future ? "booked" : rand() < 0.95 ? "attended" : "no_show"},
                        ${centerIndex === 0 ? "in_app" : "on_site"}, ${paid ? "paid" : "pending"}, ${s.prices[centerIndex]!})
                returning id`;
              // A paid booking has its payment, so the dashboard counts what was collected.
              if (paid && s.prices[centerIndex]! > 0) {
                await tx`
                  insert into payments (coach_id, booking_id, provider, amount_cents, status, paid_at)
                  values (${coachId}, ${booking!.id as string}, ${centerIndex === 0 ? "fake" : "cash"}, ${s.prices[centerIndex]!}, 'succeeded', ${lessonEnd.toISO()!})`;
              }
            }
            cursor = lessonEnd;
          }
        }
      }

      // Lesson reports: ratings that improve over time, some comments shared with the student.
      const cats = await tx`select id, name from skill_categories where coach_id = ${coachId} order by position`;
      const catId = (name: string) => cats.find((c) => c.name === name)!.id as string;
      const focus = [["Volée", "Bandeja", "Placement"], ["Víbora", "Smash", "Sortie de vitre"], ["Lob", "Retour", "Stratégie"], ["Service", "Volée", "Mental"]];
      const COMMENTS = [
        "Bonne séance, la préparation est plus rapide.",
        "Attention à rester bas sur les jambes en défense.",
        "Gros progrès sur le placement au filet.",
        "Encore trop de fautes directes en fin de séance : travailler la régularité.",
        "Très bonne intensité, on garde ce rythme.",
        "La bandeja part trop à plat, on reprend la prise la prochaine fois.",
        "Bon travail de la sortie de vitre côté revers.",
      ];
      const past = await tx`
        select b.lesson_id, b.student_id, l.starts_at, cs.level
        from bookings b join lessons l on l.id = b.lesson_id join coach_students cs on cs.student_id = b.student_id and cs.coach_id = b.coach_id
        where b.coach_id = ${coachId} and b.status = 'attended' order by l.starts_at`;
      const start = today.minus({ months: 3 }).toMillis();
      const span = DateTime.now().toMillis() - start;
      let notes = 0;
      for (const b of past) {
        if (rand() > 0.6) continue;
        const idx = studentIds.indexOf(b.student_id as string);
        const progress = ((b.starts_at as Date).getTime() - start) / span; // 0 → 1 over the 3 months
        const base = 1.5 + Number(b.level ?? 3) / 3;
        const [note] = await tx`
          insert into lesson_notes (coach_id, lesson_id, student_id, comment, visibility, shared_at)
          values (${coachId}, ${b.lesson_id as string}, ${b.student_id as string}, ${COMMENTS[Math.floor(rand() * COMMENTS.length)]!},
                  ${rand() < 0.5 ? "shared" : "private"}, now())
          returning id`;
        for (const name of focus[idx % focus.length]!.slice(0, 2 + Math.floor(rand() * 2))) {
          const rating = Math.max(1, Math.min(5, Math.round(base + progress * 1.5 + (rand() - 0.5))));
          await tx`
            insert into lesson_note_ratings (coach_id, note_id, category_id, rating)
            values (${coachId}, ${note!.id as string}, ${catId(name)}, ${rating})`;
        }
        notes++;
      }
      // Plans and goals for a few students.
      for (const [i, sid] of studentIds.slice(0, 3).entries()) {
        const f = focus[i % focus.length]!;
        const [plan] = await tx`
          insert into training_plans (coach_id, student_id, title) values (${coachId}, ${sid}, ${"Objectif niveau supérieur"}) returning id`;
        for (const [j, title] of [`Séance 1 : ${f[0]!.toLowerCase()}`, `Séance 2 : ${f[1]!.toLowerCase()}`, "Séance 3 : match à thème"].entries()) {
          await tx`
            insert into planned_sessions (coach_id, plan_id, position, title, category_ids, done_at)
            values (${coachId}, ${plan!.id as string}, ${j + 1}, ${title}, ${j < 2 ? [catId(f[j]!)] : []}, ${j === 0 ? new Date().toISOString() : null})`;
        }
        await tx`
          insert into student_goals (coach_id, student_id, title, due_date)
          values (${coachId}, ${sid}, ${["Passer niveau 4 sur Playtomic", "Gagner un tournoi P100", "Maîtriser la víbora"][i]!}, ${today.plus({ months: 3 }).toISODate()!})`;
      }

      // A couple of personal calendar events this week (as if synced from Google).
      const monday = today.startOf("week");
      const personal = [
        { title: "Dentiste", start: monday.plus({ days: 2 }).set({ hour: 18 }), minutes: 60 },
        { title: "Anniversaire Julie", start: monday.plus({ days: 3 }).set({ hour: 20 }), minutes: 120 },
      ];
      for (const [i, e] of personal.entries()) {
        await tx`
          insert into external_events (coach_id, provider, calendar_id, external_id, title, starts_at, ends_at)
          values (${coachId}, 'fake', 'primary', ${`demo-${i}`}, ${e.title}, ${e.start.toISO()!}, ${e.start.plus({ minutes: e.minutes }).toISO()!})`;
      }
      // WhatsApp: the coach's style, as if learnt from his history (connect the sandbox number in the app).
      const style = {
        address: "tu",
        familiarity: 0.7,
        emojis: ["🎾", "💪"],
        emojiRate: 0.6,
        avgWords: 14,
        greetings: ["Salut"],
        signoffs: ["à plus"],
        expressions: ["pas de souci", "on se voit"],
        quietHours: [22, 23, 0, 1, 2, 3, 4, 5, 6],
        faq: {
          price: "45€ le cours individuel, 25€ par personne en collectif 🎾",
          parking: "Oui, parking gratuit juste devant le club 👍",
          gear: "Pas besoin de raquette, je t'en prête une 🎾",
          late: "Pas de souci, préviens-moi juste 10 min avant 👍",
        },
        notes: "Ne jamais proposer de créneau avant 9h le week-end.",
        sampleSize: 320,
      };
      await tx`update coaches set style_profile = ${tx.json(style)} where id = ${coachId}`;
      const examples: [string, string][] = [
        ["C'est combien un cours ?", "45€ le cours individuel, 25€ par personne en collectif 🎾"],
        ["Il y a un parking au club ?", "Oui, parking gratuit juste devant le club 👍"],
        ["Faut que j'amène une raquette ?", "Pas besoin de raquette, je t'en prête une 🎾"],
        ["Je vais être en retard de 10 min", "Pas de souci, préviens-moi juste 10 min avant 👍"],
        ["On joue s'il pleut ?", "Les terrains sont couverts à Lyon, on joue quoi qu'il arrive 💪"],
        ["Je suis débutant, c'est ok ?", "Bien sûr ! On adapte tout à ton niveau, tu vas voir ça va vite 💪"],
      ];
      for (const [q, a] of examples) {
        await tx`insert into style_examples (coach_id, question, answer, source) values (${coachId}, ${q}, ${a}, 'import')`;
      }
      await tx`insert into history_imports (coach_id, source, messages, pairs, consent_at) values (${coachId}, 'import', 320, 6, now())`;

      // Phase 7: two ready-made automations and one custom agent.
      for (const key of ["post_lesson_report", "weekly_recap"]) {
        const a = AUTOMATION_TEMPLATES.find((x) => x.templateKey === key)!;
        await tx`
          insert into automations (coach_id, name, template_key, trigger, conditions, action, require_approval)
          values (${coachId}, ${a.name}, ${key}, ${tx.json(a.trigger as never)}, ${tx.json(a.conditions as never)}, ${tx.json(a.action as never)}, ${a.requireApproval})`;
      }
      const cm = AGENT_TEMPLATES.find((x) => x.templateKey === "community_manager")!;
      await tx`
        insert into custom_agents (coach_id, name, template_key, address, emojis, instructions, tools, channels)
        values (${coachId}, ${cm.name}, ${cm.templateKey}, ${cm.address}, ${cm.emojis}, ${cm.instructions}, ${cm.tools}, ${cm.channels})`;

      // Overlapping personal events and lessons are fine in the demo: lessons come first, events just show.
      console.log(`demo coach ${coachId}: 2 centers, ${sessions.length} session types, ${studentIds.length} students, ${lessons} lessons, ${notes} reports`);
    });
  } finally {
    await sql.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  await seed(url);
}
