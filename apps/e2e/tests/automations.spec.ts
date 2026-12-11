import { expect, type Page, test } from "@playwright/test";

/** Phase 7 : automatisations prêtes à l'emploi et agents personnalisés. */

async function login(page: Page) {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
}

test("le coach ajoute la relance des inactifs et la met en pause", async ({ page }) => {
  await login(page);
  await page.goto("/automations");
  await expect(page.getByTestId("automations-screen")).toBeVisible();
  const tpl = page.getByTestId("automation-template-inactive_30");
  const add = tpl.getByTestId("automation-add");
  if (await add.isVisible()) await add.click();
  await expect(tpl).toContainText("Ajoutée");
  const item = page.getByTestId("automation-item").filter({ hasText: "Relance des élèves inactifs" });
  await expect(item).toContainText("Élève sans cours depuis 30 jours");
  await item.getByTestId("automation-enabled").click();
  await item.getByTestId("automation-enabled").click();
});

test("un agent créé depuis un modèle répond dans le chat avec ses seuls outils", async ({ page }, info) => {
  await login(page);
  await page.goto("/agents");
  await page.getByTestId("agent-template-secretary").getByTestId("agent-use-template").click();
  await page.getByTestId("agent-name").fill(`Secrétaire ${info.project.name}`);
  await page.getByTestId("agent-save").click();
  await expect(page.getByTestId("agent-item").filter({ hasText: `Secrétaire ${info.project.name}` })).toBeVisible();

  await page.goto("/");
  await page.getByTestId("tab-chat").click();
  const panel = page.getByTestId("chat-panel").last();
  await panel.getByTestId("chat-agent").filter({ hasText: `Secrétaire ${info.project.name}` }).click();
  await expect(panel).toContainText(`Tu parles à « Secrétaire ${info.project.name} »`);
  await panel.getByTestId("chat-input").fill("Qui me doit de l'argent ?");
  await panel.getByTestId("chat-send").click();
  await expect(panel.getByTestId("ai-payments-card")).toBeVisible();
});
