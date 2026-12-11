import { expect, test } from "@playwright/test";

/** Phase 6 : Instagram en bac à sable (visuel des créneaux libres, story publiée) et terrains à réserver. */

test("le coach génère le visuel de ses créneaux libres et publie la story", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/instagram");
  await expect(page.getByTestId("instagram-screen")).toBeVisible();
  const connect = page.getByTestId("ig-connect");
  if (await connect.isVisible()) await connect.click();
  await expect(page.getByTestId("instagram-screen")).toContainText("@coach.sandbox");

  await page.getByTestId("ig-generate").click();
  const preview = page.getByTestId("ig-preview");
  await expect(preview).toBeVisible();
  // The image is really served by the API (public URL for Instagram).
  await expect.poll(() => preview.evaluate((el) => (el.querySelector("img") as HTMLImageElement | null)?.naturalWidth ?? (el as HTMLImageElement).naturalWidth ?? 0)).toBeGreaterThan(0);
  await page.getByTestId("ig-publish").click();
  await expect(preview).toHaveCount(0);
  await expect(page.getByTestId("broadcast-queue")).toContainText("Envoyée");
});

test("le tableau de bord liste les terrains à réserver avec Playtomic", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByTestId("court-tasks")).toBeVisible();
});
