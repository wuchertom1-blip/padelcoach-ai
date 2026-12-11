import { expect, type Page, test } from "@playwright/test";

/** Phase 3: le coach suit ses élèves (fiche, compte rendu noté, plan, tableau de bord). */

async function loginDemo(page: Page) {
  await page.goto("/");
  await page.getByTestId("demo-login").click();
  await expect(page.getByTestId("agenda-screen")).toBeVisible();
}

test("la fiche élève montre la progression, les stats et l'historique", async ({ page }) => {
  await loginDemo(page);
  await page.goto("/students");
  await page.getByTestId("student-search").fill("Léa");
  await page.getByTestId("student-Léa Martin").click();
  await expect(page.getByTestId("student-file")).toBeVisible();
  await expect(page.getByTestId("radar")).toBeVisible();
  await expect(page.getByTestId("plan-card")).toContainText("Séance 1");
  await expect(page.getByTestId("goals-card")).toContainText("Passer niveau 4");

  await page.getByText("Stats", { exact: true }).click();
  await expect(page.getByTestId("monthly-chart")).toBeVisible();
  await expect(page.getByTestId("stat-lessons")).not.toContainText(/^0$/);

  await page.getByText("Historique", { exact: true }).click();
  await expect(page.getByTestId("history-row").first()).toBeVisible();
});

test("le coach fait un compte rendu noté et le partage avec l'élève", async ({ page }) => {
  await loginDemo(page);
  await page.goto("/students");
  await page.getByTestId("student-search").fill("Hugo");
  await page.getByTestId("student-Hugo Bernard").click();
  await page.getByText("Historique", { exact: true }).click();
  await page.getByTestId("history-report").first().click();
  await expect(page.getByTestId("report-screen")).toBeVisible();

  // Volée: 4/5, Bandeja: unselect then 3/5.
  await page.getByTestId("rate-Volée-4").click();
  await page.getByTestId("rate-Bandeja-3").click();
  const comment = `Volée solide, garder la raquette haute ${Date.now()}`;
  await page.getByTestId("report-comment").fill(comment);
  await page.getByText("Partagé avec l'élève").click();
  await page.getByTestId("save-report").click();

  await expect(page.getByTestId("student-file")).toBeVisible();
  await page.getByText("Suivi", { exact: true }).click();
  await expect(page.getByTestId("student-note").filter({ hasText: comment })).toBeVisible();
});

test("le coach ajoute un élève et lui fixe un objectif", async ({ page }) => {
  await loginDemo(page);
  await page.goto("/students");
  await page.getByTestId("add-student").click();
  const last = `Nouveau${Date.now() % 100000}`;
  await page.getByTestId("student-first").fill("Sam");
  await page.getByTestId("student-last").fill(last);
  await page.getByTestId("student-level").fill("2.5");
  await page.getByTestId("save-student").click();
  await expect(page.getByTestId("student-file")).toContainText(`Sam ${last}`);
  await page.getByTestId("goal-title").fill("Passer niveau 3");
  await page.getByTestId("add-goal").click();
  await expect(page.getByTestId("goals-card")).toContainText("Passer niveau 3");
});

test("le tableau de bord montre le CA, le remplissage et les élèves à relancer", async ({ page }) => {
  await loginDemo(page);
  await page.goto("/dashboard");
  await expect(page.getByTestId("revenue-collected")).toContainText("€");
  await expect(page.getByTestId("fill-card")).toContainText("%");
  await expect(page.getByTestId("inactive-student").first()).toBeVisible();
});
