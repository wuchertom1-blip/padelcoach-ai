import { expect, type Page, test } from "@playwright/test";

/** Parcours « l'élève réserve et paie » (Phase 2). No account: the coach's public link only. */

const unique = () => Math.random().toString(36).slice(2, 8);

async function pickFirstSlot(page: Page) {
  // Next week always has seeded availability; this week may already be over.
  await page.getByTestId("next-week").click();
  const slot = page.locator('[data-testid^="slot-"]').first();
  await expect(slot).toBeVisible();
  await slot.click();
}

async function fillContact(page: Page, tag: string) {
  await page.getByTestId("contact-first").fill("Léa");
  await page.getByTestId("contact-last").fill(`Martin ${tag}`);
  await page.getByTestId("contact-email").fill(`lea.${tag}@example.com`);
  await page.getByTestId("contact-phone").fill("+33 6 11 22 33 44");
  await page.getByTestId("consent").click();
}

test("l'élève réserve et paie en ligne à Padel Club Lyon", async ({ page }) => {
  await page.goto("/c/coach-max");
  await expect(page.getByTestId("booking-page")).toBeVisible();
  await page.getByTestId("session-Cours individuel 1h").click();
  await page.getByTestId("center-Padel Club Lyon").click();
  await pickFirstSlot(page);
  await fillContact(page, unique());

  await expect(page.getByTestId("booking-summary")).toContainText("Padel Club Lyon");
  await page.getByTestId("confirm-booking").click();

  // Sandbox checkout page served by the API, then back to the manage page.
  await expect(page.getByText("MODE TEST")).toBeVisible();
  await page.getByRole("button", { name: /Payer/ }).click();
  await expect(page.getByTestId("manage-booking")).toBeVisible();
  await expect(page.getByTestId("paid-status")).toBeVisible();
  await expect(page.getByText("Réservé ✓")).toBeVisible();
});

test("l'élève réserve avec paiement sur place, puis annule gratuitement", async ({ page }) => {
  await page.goto("/c/coach-max");
  await page.getByTestId("session-Cours individuel 1h").click();
  await page.getByTestId("center-Urban Padel Villeurbanne").click();
  await pickFirstSlot(page);
  await fillContact(page, unique());
  await expect(page.getByTestId("booking-summary")).toContainText("Paiement sur place");
  await page.getByTestId("confirm-booking").click();

  await expect(page.getByTestId("manage-booking")).toBeVisible();
  await expect(page.getByTestId("payment-card")).toContainText("À régler sur place");
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("cancel-booking").click();
  await expect(page.getByTestId("cancel-result")).toBeVisible();
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
});

test("le coach voit son lien de réservation et le paiement en ligne actif", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/payments");
  await expect(page.getByTestId("booking-link")).toContainText("/c/coach-max");
  await expect(page.getByTestId("stripe-active")).toBeVisible();
});
