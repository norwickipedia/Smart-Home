// End-to-end check against a server running in mock mode (see README "Develop").
// Usage: node scripts/e2e-screenshots.mjs [baseUrl] [outDir]
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const base = process.argv[2] ?? "http://localhost:8099";
const out = process.argv[3] ?? "screenshots";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
const ctx = await browser.newContext({ ...devices["iPhone 15"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const step = (s) => console.log("✓", s);
const pin = async (digits) => {
  for (const d of digits) await page.getByRole("button", { name: d, exact: true }).first().click();
  await page.getByRole("button", { name: "Go" }).click();
};
const api = (path, init) => page.evaluate(async ([p, i]) => (await fetch(p, i)).json(), [path, init]);

await page.goto(base);
await page.getByText("Enter the family PIN").waitFor();
await page.getByPlaceholder("Your name (optional)").fill("Sam");
await shot("01-pin");
await pin("1234");
await page.getByRole("heading", { name: "Home" }).waitFor();
step("logged in with family PIN");

// ---- Home list ----
await page.getByRole("button", { name: "List view" }).click();
await page.getByText("Living Room Lamp").waitFor();
await shot("02-home-list");
await page.getByRole("button", { name: /Ceiling Light/ }).click();
await page.waitForFunction(async () => (await (await fetch("/api/home")).json()).entities.find((e) => e.entity_id === "light.ceiling").state === "on");
step("tapping a tile toggles the light in HA (mock)");
await page.getByRole("button", { name: /Kitchen Lights/ }).click({ delay: 600 }); // long-press → details
await page.getByText("Brightness").waitFor();
await shot("03-light-sheet");
await page.mouse.click(200, 80); // close sheet
step("long-press opens brightness controls");

// ---- 3D (as admin) ----
await page.getByRole("button", { name: "3D view" }).click();
await page.getByText("Make your 3D house").waitFor();
await page.getByRole("button", { name: "Unlock setup" }).click();
await page.locator(".sheet").getByText("Enter the admin PIN").waitFor();
for (const d of "9999") await page.locator(".sheet").getByRole("button", { name: d, exact: true }).click();
await page.locator(".sheet").getByRole("button", { name: "Go" }).click();
await page.getByRole("button", { name: "Try a demo house" }).click();
await page.locator(".marker").first().waitFor({ timeout: 20000 });
await page.waitForTimeout(800);
await shot("04-home-3d");
const before = (await api("/api/home")).entities.find((e) => e.entity_id === "light.bedroom").state;
await page.getByRole("button", { name: /^Bedroom Light:/ }).click();
await page.waitForFunction(async (b) => (await (await fetch("/api/home")).json()).entities.find((e) => e.entity_id === "light.bedroom").state !== b, before);
await page.waitForTimeout(500);
await shot("05-home-3d-toggled");
step("tapping a 3D marker toggles the light");
await page.getByRole("button", { name: "Edit" }).click();
await page.getByText("Pick a device").waitFor();
await shot("06-home-3d-edit");
await page.getByRole("button", { name: "Done" }).click();
step("3D edit mode opens");

// ---- Remote ----
await page.getByRole("button", { name: "Remote" }).click();
await page.getByRole("button", { name: "OK" }).waitFor();
await page.getByRole("button", { name: "Volume up" }).dispatchEvent("pointerdown");
await page.getByRole("button", { name: "Volume up" }).dispatchEvent("pointerup");
await page.getByRole("button", { name: "OK" }).click();
await page.getByRole("button", { name: "Hulu" }).click();
await page.waitForTimeout(300);
await shot("07-remote");
step("remote buttons send keys / launch apps (mock TV)");

// ---- Shows ----
await page.getByRole("button", { name: "Shows" }).click();
await page.locator(".poster").first().waitFor();
await shot("08-shows");
await page.locator(".poster").first().click();
await page.getByRole("button", { name: /Play on/ }).click();
await page.getByRole("button", { name: /Type .* on TV/ }).waitFor();
await shot("09-show-sheet-played");
await page.getByRole("button", { name: /Type .* on TV/ }).click();
await page.getByRole("button", { name: "Add to My List" }).click();
await page.getByRole("button", { name: "In My List" }).waitFor();
await page.mouse.click(200, 60);
step("play on TV + type title fallback + add to My List");

await page.getByRole("button", { name: "My List" }).click();
await page.locator(".poster").first().waitFor();
await shot("10-my-list");
step("My List shows saved title");

await browser.close();
const relevant = errors.filter((e) => !/favicon|WebGL|GPU stall|swiftshader/i.test(e));
if (relevant.length) {
  console.error("Browser errors:\n" + relevant.join("\n"));
  process.exit(1);
}
console.log(`All good. Screenshots in ${out}/`);
