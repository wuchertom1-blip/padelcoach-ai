import { expect, test } from "@playwright/test";

/** Apparence : le choix Clair / Sombre / Auto s'applique tout de suite et reste après rechargement. */

test("le coach passe l'app en clair puis en sombre", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
  await page.goto("/settings");
  const screen = page.getByTestId("settings-screen");
  await expect(screen).toHaveCSS("background-color", "rgb(14, 14, 14)");
  await page.getByTestId("theme-choice").getByText("Clair").click();
  await expect(screen).toHaveCSS("background-color", "rgb(244, 244, 243)");
  await page.reload();
  await expect(page.getByTestId("settings-screen")).toHaveCSS("background-color", "rgb(244, 244, 243)");
  await page.getByTestId("theme-choice").getByText("Auto").click();
  await expect(page.getByTestId("settings-screen")).toHaveCSS("background-color", "rgb(14, 14, 14)");
});
