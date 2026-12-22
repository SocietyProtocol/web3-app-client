import type { Locator, Page } from "@playwright/test";
import { URLS } from "../../../src/consts/urls";
import { expect, test } from "../../fixtures";
import { ShellNavigationPage } from "../../support/pages/shell-navigation";

/**
 * The Society Protocol links in the footer (matching Figma 195:1449) and in
 * the mobile drawer below 900px. Header SocialLinks and sidebar DocsBanner
 * were removed to match Figma; Docs now lives in the Footer APP column.
 */

const ALL_LINKS = [
  { id: "website", name: "Society Protocol website", href: URLS.WEBSITE, label: "Website" },
  { id: "forum", name: "Forum", href: URLS.FORUM, label: "Forum" },
  { id: "youtube", name: "YouTube", href: URLS.YOUTUBE },
  { id: "discord", name: "Discord", href: URLS.DISCORD },
  { id: "x", name: "X", href: URLS.TWITTER },
] as const;

const LINKS = ALL_LINKS.filter((link) => link.href !== null);
const NEW_TAB = " (opens in a new tab)";
const DOCS_URL = URLS.DOCS;

/** The widest name a profile may have (src/validation/account.ts: 100 characters), with no break in it. */
const LONG_NAME = `A14 ${"W".repeat(96)}`;

/** Checks what every drawer link must carry. */
async function expectAllDrawerLinks(nav: ShellNavigationPage) {
  for (const link of LINKS) {
    const anchor = nav.socialLink(link.id);
    await expect(anchor).toBeVisible();
    await expect(anchor).toHaveAttribute("href", link.href!);
    await expect(anchor).toHaveAttribute("target", "_blank");
    await expect(anchor).toHaveAttribute("rel", /noopener/);
    await expect(anchor).toHaveAccessibleName(`${link.name}${NEW_TAB}`);
  }
  if (URLS.YOUTUBE === null) await expect(nav.socialLink("youtube")).toHaveCount(0);
}

/** True when the header is no wider than the page shows. */
function headerFits(page: Page): Promise<boolean> {
  return page.getByRole("banner").evaluate((header) => header.scrollWidth <= header.clientWidth);
}

async function edges(locator: Locator): Promise<{ left: number; right: number }> {
  const box = await locator.boundingBox();
  expect(box, "element is on screen").not.toBeNull();
  return { left: box!.x, right: box!.x + box!.width };
}

test.describe("external links", () => {
  test(
    "A12: the footer renders a semantic landmark with APP links, HELP Contact Support, and social icons in order",
    { tag: ["@smoke"] },
    async ({ page }) => {
      const nav = new ShellNavigationPage(page);
      await page.goto("/");
      await expect(nav.homeHeading).toBeVisible();

      // Header has no duplicated SocialLinks; Sidebar has no DocsBanner.
      await expect(nav.headerSocialLinks).toHaveCount(0);
      await expect(nav.docsBanner).toHaveCount(0);
      await expect(nav.sidebarItems).toHaveCount(8);

      // Semantic <footer> landmark.
      const footer = page.getByRole("contentinfo");
      await expect(footer).toBeVisible();
      await expect(footer).toHaveAttribute("data-testid", "shell-footer");

      // APP column links (Home, Badges, Communities, Docs).
      await expect(footer.getByRole("heading", { name: "APP", exact: true })).toBeVisible();
      await expect(footer.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", "/");
      await expect(footer.getByRole("link", { name: "Badges", exact: true })).toHaveAttribute("href", "/badges");
      await expect(footer.getByRole("link", { name: "Communities", exact: true })).toHaveAttribute(
        "href",
        "/communities",
      );
      const docs = footer.getByRole("link", { name: `Docs${NEW_TAB}`, exact: true });
      await expect(docs).toHaveAttribute("href", DOCS_URL);
      await expect(docs).toHaveAttribute("target", "_blank");
      await expect(docs).toHaveAttribute("rel", /noopener/);

      // HELP column Contact Support link.
      await expect(footer.getByRole("heading", { name: "HELP", exact: true })).toBeVisible();
      const support = footer.getByRole("link", { name: `Contact Support${NEW_TAB}`, exact: true });
      await expect(support).toHaveAttribute("href", URLS.DISCORD);
      await expect(support).toHaveAttribute("target", "_blank");
      await expect(support).toHaveAttribute("rel", /noopener/);

      // Social icons row in order.
      const anchors = nav.footerSocialLinks.getByRole("link");
      await expect(anchors).toHaveCount(LINKS.length);
      for (const [index, link] of LINKS.entries()) {
        const anchor = anchors.nth(index);
        await expect(anchor).toHaveAttribute("data-testid", `footer-social-link-${link.id}`);
        await expect(anchor).toHaveAttribute("href", link.href!);
        await expect(anchor).toHaveAttribute("target", "_blank");
        await expect(anchor).toHaveAttribute("rel", /noopener/);
        await expect(anchor).toHaveAccessibleName(`${link.name}${NEW_TAB}`);
        await expect(anchor).not.toHaveAttribute("aria-current");
      }
    },
  );

  test(
    "A14: with a connected member's longest name the header fits at 900, 1024, 1199 and 1200px",
    { tag: ["@core"] },
    async ({ page, pages, persona }) => {
      await persona("member", { name: LONG_NAME });
      const nav = new ShellNavigationPage(page);
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.goto("/");
      await pages.shell.connect();
      const name = pages.shell.accountButton.getByTitle(LONG_NAME);
      await expect(name).toBeVisible();

      for (const width of [900, 1024, 1199, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(nav.headerSocialLinks).toHaveCount(0);
        await expect.poll(() => headerFits(page), `header fits at ${width}px`).toBe(true);

        const logo = await edges(nav.headerLogoLink);
        const account = await edges(pages.shell.accountButton);
        expect(account.left, `account button clears the logo at ${width}px`).toBeGreaterThanOrEqual(logo.right);
        expect(account.right, `account button on screen at ${width}px`).toBeLessThanOrEqual(width);
        expect(
          await name.evaluate((el) => el.scrollWidth > el.clientWidth),
          `name is truncated at ${width}px`,
        ).toBe(true);
      }
    },
  );

  for (const viewport of [
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
  ]) {
    test.describe(`at ${viewport.width}px`, () => {
      test.use({ viewport });

      test(
        `A14: at ${viewport.width}px the mobile drawer shows the social links`,
        { tag: ["@core"] },
        async ({ page, pages }) => {
          const nav = new ShellNavigationPage(page);
          await page.goto("/");
          await expect(nav.homeHeading).toBeVisible();

          await expect(nav.headerSocialLinks).toHaveCount(0);
          await expect(nav.socialLinks).toHaveCount(0);
          await expect.poll(() => headerFits(page), "header fits").toBe(true);

          await pages.shell.menuButton.click();
          await expect(nav.socialLinks).toHaveCount(1);
          await expectAllDrawerLinks(nav);
          const website = await nav.socialLink("website").boundingBox();
          const discord = await nav.socialLink("discord").boundingBox();
          const x = await nav.socialLink("x").boundingBox();
          expect(discord!.y).toBeGreaterThan(website!.y + website!.height - 1);
          expect(Math.abs(x!.y - discord!.y)).toBeLessThan(2);
        },
      );

      test(
        `A14: at ${viewport.width}px a connected member's longest name fits the header`,
        { tag: ["@core"] },
        async ({ page, pages, persona }) => {
          await persona("member", { name: LONG_NAME });
          const nav = new ShellNavigationPage(page);
          await page.goto("/");
          await pages.shell.connect();
          await expect(pages.shell.accountButton.getByTitle(LONG_NAME)).toBeVisible();

          await expect(nav.headerSocialLinks).toHaveCount(0);
          await expect.poll(() => headerFits(page), "header fits").toBe(true);
          const account = await edges(pages.shell.accountButton);
          expect(account.right, "account button on screen").toBeLessThanOrEqual(viewport.width);
          expect(account.left, "account button clears the logo").toBeGreaterThanOrEqual(
            (await edges(nav.headerLogoLink)).right,
          );
        },
      );
    });
  }

  test(
    "A15: the Docs link in the footer opens the docs in a new tab",
    { tag: ["@core"] },
    async ({ page, context }) => {
      const nav = new ShellNavigationPage(page);
      await page.goto("/");
      await expect(nav.homeHeading).toBeVisible();
      await expect(nav.docsBanner).toHaveCount(0);

      const docs = nav.footer.getByRole("link", { name: `Docs${NEW_TAB}`, exact: true });
      await expect(docs).toHaveAttribute("href", DOCS_URL);
      await context.route(`${DOCS_URL}/**`, (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: "<title>docs</title>docs" }),
      );
      const popupPromise = page.waitForEvent("popup");
      await docs.click();
      const popup = await popupPromise;
      await expect(popup).toHaveURL((url) => url.origin === DOCS_URL);
      await popup.close();
      await expect(page).toHaveURL((url) => url.pathname === "/");
    },
  );
});
