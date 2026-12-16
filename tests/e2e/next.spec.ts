import { test, expect } from "@playwright/test";
test("catalog is usable offline and drafts do not upload", async ({
  page,
  context,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") sent.push(r.url());
  });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.getByRole("link", { name: "Product catalog" }).click();
  await page.getByPlaceholder(/Search brand/).fill("ketchup");
  await expect(page.locator(".catalog-grid article")).toHaveCount(2);
  await page.getByRole("link", { name: "Community reports" }).click();
  await page.getByLabel("Product and variant").fill("Example biscuits");
  await page.getByLabel(/Describe the change/).fill("New recipe");
  await page.getByRole("button", { name: "Save text draft" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /Text saved/ }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Product and variant")).toHaveValue(
    "Example biscuits",
  );
  await context.setOffline(false);
  expect(sent).toEqual([]);
});
test("encrypted library imports with preview in a new browser", async ({
  page,
  browser,
}) => {
  await page.goto("/scanner?mode=text");
  await page.locator("#product-name").fill("Vault test");
  await page.locator("#ingredients").fill("sugar, salt");
  await page
    .getByRole("button", { name: "Check ingredients", exact: true })
    .click();
  await page.getByRole("button", { name: "Save product", exact: true }).click();
  await expect(
    page.getByRole("link", { name: /View saved product/ }),
  ).toBeVisible();
  await page.goto("/products");
  await page.getByText("Encrypted backup", { exact: true }).click();
  await page.getByLabel(/Backup password/).fill("sample test password");
  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Encrypt & save" }).click();
  const file = await (await saving).path();
  const other = await browser.newPage();
  await other.goto("http://127.0.0.1:4173/products");
  await other.getByText("Encrypted backup", { exact: true }).click();
  await other.getByLabel(/Backup password/).fill("sample test password");
  await other.getByLabel("Open encrypted file").setInputFiles(file);
  await expect(other.getByText("Restore preview")).toBeVisible();
  await other.getByRole("button", { name: "Merge backup" }).click();
  await expect(other.getByRole("link", { name: /Vault test/ })).toBeVisible();
  await other.close();
});
