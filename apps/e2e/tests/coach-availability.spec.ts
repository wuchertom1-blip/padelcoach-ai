import { expect, type Page, test } from "@playwright/test";

/** Parcours « le coach met ses dispos » (Phase 1). Runs on desktop and mobile viewports. */

async function loginDemo(page: Page) {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
}

function nextSunday(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }); // YYYY-MM-DD
}

test("the demo coach sees the week with lessons, availability and personal events", async ({ page }) => {
  await loginDemo(page);
  await expect(page.getByTestId("agenda-title")).toBeVisible();
  await expect(page.locator('[data-testid^="lesson-"]').first()).toBeVisible();
  await expect(page.getByTestId("availability-window").first()).toBeAttached();
  await expect(page.getByTestId("personal-event").first()).toBeAttached();
});

test("le coach met ses dispos : chaque dimanche 10h-12h à Padel Club Lyon", async ({ page }) => {
  await loginDemo(page);
  const sunday = nextSunday();
  // Seeded rules never cover Sunday.
  await page.getByTestId("add-availability").click();
  await expect(page.getByTestId("availability-form")).toBeVisible();

  await page.getByTestId("center-Padel Club Lyon").click();
  // Unselect the pre-selected day, select Sunday.
  for (const d of [1, 2, 3, 4, 5, 6]) {
    const chip = page.getByTestId(`weekday-${d}`);
    if ((await chip.getAttribute("aria-selected")) === "true") await chip.click();
  }
  await page.getByTestId("weekday-7").click();
  await page.getByTestId("start-time").fill("10:00");
  await page.getByTestId("end-time").fill("12:00");
  await expect(page.getByTestId("availability-preview")).toContainText(/1[0-9] créneaux|[2-9] créneaux/);
  await page.getByTestId("save-availability").click();

  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  // Go to the week containing next Sunday if it is not the current one.
  const column = page.getByTestId(`day-column-${sunday}`);
  if (!(await column.count())) await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page.getByTestId(`day-column-${sunday}`).getByTestId("availability-window").first()).toBeAttached();
});

test("dragging on the agenda opens the form with the dragged hours (desktop)", async ({ page, isMobile }) => {
  test.skip(isMobile, "mouse drag is the desktop gesture; touch uses press-and-hold");
  await loginDemo(page);
  // Thursday column, early afternoon (free in the demo data, away from the floating button).
  const column = page.locator('[data-testid^="day-column-"]').nth(3);
  const box = (await column.boundingBox())!;
  const x = box.x + box.width / 2;
  // 52 px per hour from 07:00: 13:00 → 312 px, 15:00 → 416 px.
  await page.mouse.move(x, box.y + 312 + 4);
  await page.mouse.down();
  await page.mouse.move(x, box.y + 360, { steps: 5 });
  await expect(page.getByTestId("drag-draft")).toBeVisible();
  await page.mouse.move(x, box.y + 416 + 4, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("availability-form")).toBeVisible();
  await expect(page.getByTestId("start-time")).toHaveValue("13:00");
  await expect(page.getByTestId("end-time")).toHaveValue("15:00");
});

test("the coach creates a center and a session type with a price", async ({ page }, info) => {
  const club = `Club E2E ${info.project.name}`;
  const stage = `Stage enfants ${info.project.name}`;
  await loginDemo(page);
  await page.getByTestId("tab-more").click();
  await page.getByTestId("menu-centers").click();
  await page.getByTestId("new-center").click();
  await page.getByTestId("center-name").fill(club);
  await page.getByTestId("center-courts").fill("3");
  await page.getByTestId("save-center").click();
  await expect(page.getByTestId(`center-card-${club}`)).toBeVisible();

  await page.goBack();
  await page.getByTestId("menu-session-types").click();
  await page.getByTestId("new-session-type").click();
  await page.getByTestId("session-name").fill(stage);
  await page.getByTestId("session-duration").fill("120");
  await page.getByTestId(`price-${club}`).fill("35,50");
  await page.getByTestId("save-session-type").click();
  await expect(page.getByText(stage)).toBeVisible();
  await expect(page.getByText(`${club} 35,50`, { exact: false })).toBeVisible();
});
