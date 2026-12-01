// Settings > Phones end to end, in Chromium and Firefox, against the real service process: the
// dialog shows a code as a QR code with its warning, a phone (Node's TLS, as the app will use the
// platform's) pairs with that very code and the dialog says so, the list shows the phone, Run is
// switched on and off, and Remove asks first. The service's link listens on loopback here
// (serve-entry.ts).
import { expect, type Page } from "@playwright/test";
import { LINK_PROTOCOL } from "../../packages/contracts/src/link.ts";
import { PHONES_REREAD_MS } from "../../packages/web/src/app/phones.ts";
import {
  openLink,
  phoneKey,
  readPairing,
  type Pairing,
  type PhoneKey,
} from "../../packages/service/test/phone-client.ts";
import { test } from "./fixture.ts";
import { answerOf, axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

async function open(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/settings/phones`);
  await showsSpace(page, world.mira.name);
}

/** Settings > Phones, in the Settings window. */
const phones = (page: Page) => page.locator('[data-part="settings-phones"]');
const dialog = (page: Page) => page.getByRole("dialog", { name: "Pair a phone" });

/** A paired phone's key and pairing, to open the link again as it would. */
interface Paired {
  readonly key: PhoneKey;
  readonly pairing: Pairing;
}

/** Opens Pair a phone, and pairs a phone with the code the dialog shows. */
async function pairThroughDialog(page: Page, name: string): Promise<Paired> {
  const made = page.waitForResponse((r) => r.url().endsWith("/api/v1/machine/phone_pair"));
  await phones(page).getByRole("button", { name: "Pair a phone" }).click();
  const code = ((await (await made).json()) as { result: { code: string } }).result.code;
  await expect(
    dialog(page).getByRole("img", { name: "The pairing code as a QR code" }),
  ).toBeVisible();
  await expect(dialog(page)).toContainText("Anyone who sees this code and is on your network");
  const pairing = readPairing(code);
  const key = phoneKey();
  const opened = await openLink(pairing.addrs[0] ?? "", pairing.pin, key, {
    space: pairing.space.id,
    pair: { code: pairing.code, name, platform: "android" },
  });
  expect(opened.kind).toBe("served");
  if (opened.kind === "served") opened.link.ws.close();
  await expect(dialog(page)).toContainText(`Paired with ${name}`, { timeout: SLOW_MS });
  return { key, pairing };
}

/** The paired phone opens the link on `protocol`; served on this one, its socket is closed. */
async function reopen(phone: Paired, protocol: number): Promise<string> {
  const opened = await openLink(phone.pairing.addrs[0] ?? "", phone.pairing.pin, phone.key, {
    space: phone.pairing.space.id,
    protocol,
  });
  if (opened.kind === "served") opened.link.ws.close();
  return opened.kind;
}

const OLDER = "on this phone is older than on this computer, so it cannot connect";

test.describe("[S5.phones.e2e] Settings > Phones pairs a phone with its QR code, switches Run and removes it", () => {
  test("pair through the dialog, list, Run on and off, Remove after a confirmation", async ({
    page,
    world,
  }) => {
    // The page's own clock, so the list's next read of its own accord comes when the test says.
    await page.clock.install();
    await open(page, world);
    const phone = await pairThroughDialog(page, "Fixture phone");
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(phones(page)).toContainText("Fixture phone");
    await expect(phones(page)).toContainText(world.mira.name);
    // The phone on an older version of the link: Settings, open all along, says to update it, and
    // stops saying so once the phone connects.
    expect(await reopen(phone, LINK_PROTOCOL - 1)).toBe("update");
    await expect(phones(page)).not.toContainText(OLDER);
    await page.clock.runFor(PHONES_REREAD_MS);
    await expect(phones(page)).toContainText(OLDER);
    expect(await reopen(phone, LINK_PROTOCOL)).toBe("served");
    await page.clock.runFor(PHONES_REREAD_MS);
    await expect(phones(page)).not.toContainText(OLDER);
    await expect(phones(page)).toContainText("Fixture phone");
    const run = phones(page).getByRole("switch", { name: "Run from Fixture phone" });
    await expect(run).not.toBeChecked();
    await run.click({ force: true });
    await expect(run).toBeChecked();
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(
      phones(page).getByRole("switch", { name: "Run from Fixture phone" }),
    ).toBeChecked();
    await phones(page)
      .getByRole("switch", { name: "Run from Fixture phone" })
      .click({ force: true });
    await expect(
      phones(page).getByRole("switch", { name: "Run from Fixture phone" }),
    ).not.toBeChecked();
    await phones(page).getByRole("button", { name: "Remove Fixture phone" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove Fixture phone?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(phones(page)).not.toContainText("Fixture phone");
  });

  test("Settings > Phones, the dialog and the confirmation in Sumi and Washi at 1,440 and 390 px, axe clean", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (name) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.clock.install();
        await open(page, world);
        const phone = await pairThroughDialog(page, `Screens phone ${name}`);
        await dialog(page).getByRole("button", { name: "Done" }).click();
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          const scroll = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(scroll, `sideways scroll at ${String(width)} px`).toBe(0);
          await phones(page).scrollIntoViewIfNeeded();
          await picture(phones(page), `phones-${name}-${String(width)}.png`);
          // The phone on an older version of the link, as Settings says it.
          expect(await reopen(phone, LINK_PROTOCOL - 1)).toBe("update");
          await page.clock.runFor(PHONES_REREAD_MS);
          await expect(phones(page)).toContainText(OLDER);
          await phones(page).scrollIntoViewIfNeeded();
          await picture(phones(page), `phones-update-${name}-${String(width)}.png`);
          expect(await reopen(phone, LINK_PROTOCOL)).toBe("served");
          await page.clock.runFor(PHONES_REREAD_MS);
          await expect(phones(page)).not.toContainText(OLDER);
          // A Run off the computer holds but could not save, as the service reports it: the
          // switch's save is refused, and the list says what the service holds.
          const run = phones(page).getByRole("switch", {
            name: `Run from Screens phone ${name}`,
          });
          await run.click({ force: true });
          await expect(run).toBeChecked();
          await page.route("**/api/v1/machine/phone_rights", (route) =>
            route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                error: {
                  code: "service_unavailable",
                  message: "Run is off for this phone now. It was not saved.",
                  data: { reason: "not_saved", retryable: true },
                },
              }),
            }),
          );
          await page.route("**/api/v1/machine/phones", async (route) => {
            const real = await answerOf(route);
            const body = (await real.json()) as { result: { phones: Record<string, unknown>[] } };
            for (const phone of body.result.phones)
              Object.assign(phone, { run: false, unsaved: "run_off" });
            await route.fulfill({ response: real, json: body });
          });
          await run.click({ force: true });
          await expect(phones(page)).toContainText(
            "Run is off for this phone now. This was not saved",
          );
          await expect(run).not.toBeChecked();
          await picture(phones(page), `phones-unsaved-${name}-${String(width)}.png`);
          await page.unroute("**/api/v1/machine/phone_rights");
          await page.unroute("**/api/v1/machine/phones");
          await phones(page).getByRole("button", { name: "Switch Run off again" }).click();
          await expect(phones(page)).not.toContainText("was not saved");
          await expect(run).not.toBeChecked();
          expect(await axeFound(page, ['[data-part="window-dialog"]']), "axe on Settings").toEqual(
            [],
          );
          const made = page.waitForResponse((r) => r.url().endsWith("/api/v1/machine/phone_pair"));
          await phones(page).getByRole("button", { name: "Pair a phone" }).click();
          await made;
          await expect(dialog(page).getByRole("img")).toBeVisible();
          await picture(page, `phones-pair-${name}-${String(width)}.png`);
          expect(await axeFound(page, ['[role="dialog"]']), "axe on the dialog").toEqual([]);
          await dialog(page).getByRole("button", { name: "Close" }).click();
          await expect(dialog(page)).toHaveCount(0);
          await phones(page)
            .getByRole("button", { name: `Remove Screens phone ${name}` })
            .click();
          const confirm = page.getByRole("alertdialog");
          await expect(confirm).toBeVisible();
          await picture(page, `phones-remove-${name}-${String(width)}.png`);
          await confirm.getByRole("button", { name: "Cancel" }).click();
          await expect(confirm).toHaveCount(0);
        }
        await phones(page)
          .getByRole("button", { name: `Remove Screens phone ${name}` })
          .click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
        await expect(phones(page)).not.toContainText(`Screens phone ${name}`);
      } finally {
        await context.close();
      }
    });
  });
});
