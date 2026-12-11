import { expect, test } from "@playwright/test";

/** Phase 8 : abonnement (coach de démo abonné) et « Bien démarrer ». */

test("le coach voit son abonnement et sa configuration de départ", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/billing");
  await expect(page.getByTestId("billing-screen")).toContainText("Actif");
  await expect(page.getByTestId("billing-portal")).toBeVisible();
  await page.goto("/getting-started");
  const card = page.getByTestId("onboarding-card");
  await expect(card).toContainText("Ajouter le club où tu donnes tes cours");
  await expect(card).toContainText("Tout est prêt");
});
