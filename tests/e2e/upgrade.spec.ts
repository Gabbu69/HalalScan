import { test, expect, type Page } from "@playwright/test";
async function ready(page: Page) {
  await page.goto("/profile");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
}
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("offline packs read brand new photos after restart without uploading", async ({
  page,
  context,
}) => {
  test.setTimeout(180000);
  const uploads: string[] = [];
  context.on("request", (request) => {
    if (request.method() === "POST" || request.url().includes("/api/"))
      uploads.push(request.url());
  });
  page.on("pageerror", (err) => console.log(err.message));
  await ready(page);
  const languages = ["English", "Filipino", "Bisaya (Cebuano)", "العربية"];
  for (const [i, name] of languages.entries()) {
    await button(page, "Download " + name).click();
    await expect(page.getByText("Ready offline", { exact: true })).toHaveCount(
      i + 1,
      { timeout: 30000 },
    );
  }
  await context.setOffline(true);
  const offline = await context.newPage();
  await page.close();
  await offline.goto("http://127.0.0.1:4173/scanner?mode=photo");
  for (const [lang, label] of [
    ["eng", "sugar, salt"],
    ["fil", "tubig, asin"],
    ["ceb", "tubig, asukar"],
    ["ara", "سكر ملح"],
  ]) {
    await offline.locator("select").selectOption(lang);
    const image = await offline.evaluate((label) => {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 240;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 960, 240);
      ctx.fillStyle = "#000";
      ctx.font = "84px Arial";
      ctx.textAlign = "center";
      ctx.fillText(label, 480, 145);
      return canvas.toDataURL().split(",")[1];
    }, label);
    offline.once("dialog", (d) => d.accept());
    await offline
      .locator("input[type=file]")
      .setInputFiles({
        name: "label.png",
        mimeType: "image/png",
        buffer: Buffer.from(image, "base64"),
      });
    await expect(offline.locator("#ingredients")).toHaveValue(
      lang === "ara" ? /[\u0600-\u06ff]/ : lang === "eng" ? /sugar/i : /tubig/i,
      { timeout: 30000 },
    );
    console.log(
      "recognition",
      lang,
      await offline.locator("#ingredients").inputValue(),
    );
    await offline.locator("#ingredients").fill("");
  }
  await offline.locator("#ingredients").fill("سكر، جيلاتين");
  await button(offline, "Check ingredients").click();
  await expect(offline.locator(".result-summary")).toContainText(
    "Needs verification",
  );
  await context.setOffline(false);
  await offline.reload();
  await expect(offline.locator(".result-summary")).toBeVisible();
  expect(uploads).toEqual([]);
});
test("save, revise, compare and restore products after clearing history", async ({
  page,
  context,
}) => {
  const requests: string[] = [];
  context.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  await ready(page);
  await context.setOffline(true);
  await page.goto("/scanner");
  await page.locator("#barcode").fill("3017620422003");
  await button(page, "Look up product").click();
  await button(page, "Type ingredients instead").click();
  await page.locator("#product-name").fill("Cocoa");
  await page.locator("#ingredients").fill("sugar, milk, cocoa");
  await button(page, "Check ingredients").click();
  await button(page, "Save product").click();
  await page.getByText("View saved product", { exact: false }).click();
  await button(page, "Edit label").click();
  await page.locator("#ingredients").fill("sugar, milk, cocoa, gelatin");
  await button(page, "Check ingredients").click();
  await expect(page.locator(".diff")).toContainText("gelatin");
  await button(page, "Save updated label").click();
  await page.getByText("View saved product", { exact: false }).click();
  await expect(page.locator(".evidence-row")).toHaveCount(2);
  await page.goto("/scanner?mode=text");
  await page.locator("#product-name").fill("Biscuits");
  await page.locator("#ingredients").fill("tubig, asin");
  await button(page, "Check ingredients").click();
  await button(page, "Add to favorites").click();
  await expect(button(page, "Remove from favorites")).toBeVisible();
  await page.goto("/history");
  page.once("dialog", (d) => d.accept());
  await page.locator(".history-toolbar button").last().click();
  await expect(page.locator(".saved-row")).toHaveCount(0);
  await page.goto("/scanner");
  await page.locator("#barcode").fill("3017620422003");
  await button(page, "Look up product").click();
  await expect(page.getByRole("link", { name: /Cocoa/ })).toBeVisible();
  await page.goto("/products");
  await button(page, "Compare Cocoa").click();
  await button(page, "Compare Biscuits").click();
  await expect(page.locator(".pair")).toContainText("gelatin");
  await expect(page.locator(".pair")).toContainText("No flagged ingredients");
  await page.getByText("Backup and restore", { exact: true }).click();
  const download = page.waitForEvent("download");
  await button(page, "Export backup").click();
  const path = await (await download).path();
  expect(requests).toEqual([]);
  await context.setOffline(false);
  const fresh = await page.context().browser()!.newPage();
  await fresh.goto("http://127.0.0.1:4173/products");
  await fresh.getByText("Backup and restore", { exact: true }).click();
  for (let i = 0; i < 2; i++) {
    await fresh.locator("input[type=file]").setInputFiles(path);
    await button(fresh, "Restore products").click();
    await expect(
      fresh.getByRole("status").filter({ hasText: "Products restored" }),
    ).toBeVisible();
    await expect(fresh.locator(".saved-row")).toHaveCount(2);
  }
  await fresh.getByRole("link", { name: /Cocoa/ }).click();
  await expect(fresh.locator(".evidence-row")).toHaveCount(2);
  await fresh.close();
});

test("declining assistance keeps edits and only approved data is sent", async ({
  page,
}) => {
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/**", async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (body.lookupOnly)
      return route.fulfill({
        json: {
          product: {
            name: "Bakery",
            brand: "Example",
            ingredients: "sugar, gelatin",
          },
        },
      });
    return route.fulfill({
      json: {
        ingredients: "gelatin",
        ingredient_results: [
          { ingredient: "gelatin", status: "DOUBTFUL", api_status: "DOUBTFUL" },
        ],
        final_verdict: "REQUIRES REVIEW",
      },
    });
  });
  await page.goto("/scanner");
  await page.locator("#barcode").fill("3017620422003");
  await button(page, "Look up product").click();
  page.once("dialog", (d) => d.dismiss());
  await button(page, "Look up online").click();
  expect(sent).toHaveLength(0);
  page.once("dialog", (d) => d.accept());
  await button(page, "Look up online").click();
  await expect(page.locator("#ingredients")).toHaveValue("sugar, gelatin");
  await button(page, "Check ingredients").click();
  await expect(page.locator(".result-summary")).toContainText(
    "Needs verification",
  );
  page.once("dialog", (d) => d.dismiss());
  await button(page, "Check this term online").click();
  expect(sent).toEqual([{ barcode: "3017620422003", lookupOnly: true }]);
  page.once("dialog", (d) => d.accept());
  await button(page, "Check this term online").click();
  await expect(page.getByText(/External opinion/)).toBeVisible();
  expect(sent[1]).toEqual({ ingredients: "gelatin" });
  await page.getByText("Official references", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Find a certifier" }),
  ).toHaveAttribute("href", /dti.gov.ph/);
  await expect(page.locator(".result-summary")).toContainText(
    "Needs verification",
  );
  await page.goto("/scanner?mode=photo");
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "private.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 fake"),
    });
  await page.locator("#ingredients").fill("salt");
  page.once("dialog", (d) => d.dismiss());
  await button(page, "Read PDF online").click();
  await expect(page.locator("#ingredients")).toHaveValue("salt");
  expect(sent).toHaveLength(2);
});
test("a broken language download never becomes ready, and retry and removal work", async ({
  page,
}) => {
  await ready(page);
  await page.route("**/ocr/fil.traineddata?install", (r) =>
    r.fulfill({ body: "truncated" }),
  );
  await button(page, "Download Filipino").click();
  await expect(page.locator("#downloads [role=alert]")).toBeVisible();
  await expect(button(page, "Download Filipino")).toBeEnabled();
  await page.unroute("**/ocr/fil.traineddata?install");
  await button(page, "Download Filipino").click();
  const remove = page
    .locator("#downloads .setting-row")
    .nth(1)
    .getByRole("button");
  await expect(page.getByText("Ready offline", { exact: true })).toBeVisible({
    timeout: 25000,
  });
  await remove.click();
  await expect(button(page, "Download Filipino")).toBeEnabled();
  await page.reload();
  await expect(page.getByText("Ready offline", { exact: true })).toHaveCount(0);
  await page.goto("/scanner?mode=text");
  await page.locator("#ingredients").fill("tubig, asin");
  await button(page, "Check ingredients").click();
  await expect(page.locator(".result-summary")).toContainText(
    "No flagged ingredients",
  );
});
