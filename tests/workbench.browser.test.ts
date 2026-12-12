import { Effect } from "effect";
import { BrowserCase } from "effect/ui/html/testing";
import { page, userEvent } from "vitest/browser";
import { expect, test } from "vitest";
import { noteDrawerCases } from "../apps/web/src/NoteDrawer.cases.ts";
import "../apps/web/src/style.css";

test("the drawer restores focus and ignores a fixture response released after closing", async () => {
  const container = document.createElement("div");
  document.body.append(container);

  try {
    await Effect.gen(function* () {
      yield* BrowserCase.mount(noteDrawerCases["close-while-loading"], container);
      yield* Effect.promise(async () => {
        const trigger = page.getByRole("button", { name: "Roadmap", exact: true });
        await trigger.click();
        await expect.element(page.getByRole("dialog")).toBeVisible();
        await expect.element(page.getByText("Loading note…")).toBeVisible();
        await userEvent.keyboard("{Escape}");
        await expect.poll(() => container.querySelector(".drawer-panel")).toBeNull();
        await expect.element(trigger).toHaveFocus();
        await page.getByRole("button", { name: "Release response" }).click();
        await expect
          .element(page.getByRole("status"))
          .toHaveTextContent("Response ignored after close.");
        await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      });
    }).pipe(Effect.scoped, Effect.runPromise);
  } finally {
    container.remove();
  }
});
