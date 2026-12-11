import { expect, type Page, test } from "@playwright/test";

/** Phase 4: le chat IA (modèle de démo, sans clé) prépare, le coach valide sur une carte, peut défaire. */

async function loginDemo(page: Page) {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
}

async function openChat(page: Page) {
  await page.getByTestId("tab-chat").click();
  await expect(page.getByTestId("chat-input").last()).toBeVisible();
}

test("des dispos dictées au chat : carte de validation, exécution, puis annulation", async ({ page }) => {
  await loginDemo(page);
  await openChat(page);
  const panel = page.getByTestId("chat-panel").last();
  await panel.getByTestId("chat-input").fill("Ajoute des dispos mardi et jeudi 18h-21h à Padel Club Lyon pour tout le mois de janvier");
  await panel.getByTestId("chat-send").click();

  const card = panel.getByTestId("ai-action-card").last();
  await expect(card).toContainText("mardi et jeudi 18h-21h à Padel Club Lyon");
  await expect(card).toContainText("À valider");
  await card.getByTestId("ai-action-validate").click();
  await expect(card).toContainText("Fait");
  await card.getByTestId("ai-action-undo").click();
  await expect(card).toContainText("Annulé après coup");

  // The journal keeps the trace.
  await page.goto("/ai-journal");
  await expect(page.getByTestId("journal-entry").first()).toContainText("Padel Club Lyon");
});

test("historique d'un élève et impayés en cartes riches", async ({ page }) => {
  await loginDemo(page);
  await openChat(page);
  const panel = page.getByTestId("chat-panel").last();
  await panel.getByTestId("chat-input").fill("Combien de cours a pris Thomas depuis septembre et qu'est-ce qu'on a travaillé ?");
  await panel.getByTestId("chat-send").click();
  await expect(panel.getByTestId("chat-answer-text").last()).toContainText("Thomas Petit a pris");
  await expect(panel.getByTestId("ai-student-card")).toBeVisible();
  await expect(panel.getByTestId("ai-chart-card")).toBeVisible();

  await panel.getByTestId("chat-input").fill("Qui me doit de l'argent ?");
  await panel.getByTestId("chat-send").click();
  await expect(panel.getByTestId("ai-payments-card")).toContainText("Total dû");
});

test("un message à un élève est toujours à valider, et peut être annulé", async ({ page }) => {
  await loginDemo(page);
  await openChat(page);
  const panel = page.getByTestId("chat-panel").last();
  await panel.getByTestId("chat-input").fill("Qui me doit de l'argent ? Envoie-leur un lien de paiement");
  await panel.getByTestId("chat-send").click();
  const card = panel.getByTestId("ai-action-card").last();
  await expect(card).toContainText("lien(s) de paiement");
  await expect(card).toContainText("Envoie un message à un élève");
  await card.getByTestId("ai-action-cancel").click();
  await expect(card).toContainText("Annulé");
});

test("sur PC, l'assistant reste ouvert à côté de l'agenda", async ({ page, isMobile }) => {
  test.skip(isMobile, "panneau latéral : grands écrans");
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginDemo(page);
  const side = page.getByTestId("chat-side-panel");
  await expect(side).toBeVisible();
  await side.getByTestId("chat-example").nth(5).click();
  await expect(side.getByTestId("ai-payments-card")).toBeVisible();
  await side.getByTestId("chat-panel-close").click();
  await expect(side).toBeHidden();
  await page.getByTestId("chat-fab").click();
  await expect(page.getByTestId("chat-side-panel")).toBeVisible();
});

test("sur téléphone, le bouton flottant ouvre le chat", async ({ page, isMobile }) => {
  test.skip(!isMobile, "bouton flottant : téléphone");
  await loginDemo(page);
  await page.getByTestId("chat-fab").click();
  await expect(page.getByTestId("chat-input")).toBeVisible();
  await expect(page.getByTestId("chat-speak-toggle")).toBeVisible();
});
