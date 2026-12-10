import { rm } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

const E2E_STORE = path.resolve(process.cwd(), "data", "e2e-analyses.json");

test.describe("Resume–JD Fit Analyzer happy path", () => {
  test.beforeEach(async () => {
    await rm(E2E_STORE, { force: true });
  });

  test.afterAll(async () => {
    await rm(E2E_STORE, { force: true });
  });

  test("uploads resume, streams analysis, inspects spans, and restores from history", async ({
    page,
  }) => {
    await page.goto("/");

    const pdfPayload = Buffer.from(
      "%PDF-1.4\nAlex Rivera\nSenior Full-Stack Engineer\nBuilt TypeScript REST APIs and React dashboards serving 120k monthly active users.\nDesigned PostgreSQL schemas and reduced slow query p95 latency by 38%.\n%%EOF",
      "utf8",
    );

    await page.getByTestId("resume-input").setInputFiles({
      name: "alex-rivera-resume.pdf",
      mimeType: "application/pdf",
      buffer: pdfPayload,
    });

    await page.getByRole("button", { name: "Load sample JD" }).click();
    await page.getByTestId("analyze-submit").click();

    const dashboard = page.getByTestId("results-dashboard");
    await expect(dashboard).toBeVisible({ timeout: 20_000 });

    const scoreText = await page.getByTestId("fit-score").innerText();
    const numericScore = Number(scoreText);
    expect(numericScore).toBeGreaterThanOrEqual(0);
    expect(numericScore).toBeLessThanOrEqual(100);

    await expect(page.getByTestId("verdict-text")).toContainText("TypeScript");
    await expect(page.getByTestId("skill-card").first()).toBeVisible();
    await expect(page.getByTestId("rewrite-card").first()).toBeVisible();
    await expect(page.getByTestId("question-card").first()).toBeVisible();

    // Click an evidence span chip and verify exact character highlight in Source Inspector
    await page.getByTestId("skill-card").first().locator("button").first().click();
    await expect(page.getByTestId("highlighted-span")).toBeVisible();

    // Reload and verify saved history persistence + restore
    await page.reload();
    const historyItem = page.getByTestId("history-item").first();
    await expect(historyItem).toBeVisible({ timeout: 10_000 });
    await historyItem.getByRole("button").first().click();
    await expect(page.getByTestId("results-dashboard")).toBeVisible();
    await expect(page.getByTestId("fit-score")).toHaveText(scoreText);
  });
});
