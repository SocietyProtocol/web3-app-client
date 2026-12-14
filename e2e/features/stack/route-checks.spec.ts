import { expect, test } from "../../fixtures";

/**
 * Checks of the helpers the feature tests rely on (not of the app):
 * the recorder of what a page has shown (`seenText`).
 */
const A_SMALL_DOCUMENT = "/api/copywriting/governance";

test.describe("test helpers", () => {
  test(
    "RC-2: the recorder keeps text that was on the page only for a moment",
    { tag: ["@core"] },
    async ({ page, seenText }) => {
      await page.goto(A_SMALL_DOCUMENT);
      await page.evaluate(() => {
        const toast = document.createElement("div");
        toast.textContent = "here and gone";
        document.body.append(toast);
        toast.remove();
        const label = document.createElement("span");
        label.id = "e2e-label";
        label.append("first");
        document.body.append(label);
      });
      await page.evaluate(() => {
        document.getElementById("e2e-label")!.firstChild!.textContent = "changed in place";
      });
      const texts = await seenText.all();
      expect(texts).toContain("here and gone");
      expect(texts).toContain("first");
      expect(texts).toContain("changed in place");
      expect(await seenText.matching(/^here and/)).toEqual(["here and gone"]);
      // What a document shows while it loads is recorded too, and what was
      // seen before a navigation is kept.
      await page.goto(A_SMALL_DOCUMENT);
      const afterNavigation = await seenText.all();
      expect(afterNavigation).toContain("here and gone");
      expect(afterNavigation.some((text) => text.length > 0)).toBe(true);
    },
  );
});
