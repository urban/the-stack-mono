import { NoteRevision } from "@repo/core/contract";
import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { page } from "vitest/browser";
import { expect, test } from "vitest";
import { NotesClient, notesHttpLayer } from "../apps/web/src/client.ts";
import { AppLayers, NotesApp } from "../apps/web/src/NotesApp.ts";

test("browser creates, renames, resolves a conflict, and refreshes over real RPC", async () => {
  const container = document.createElement("div");
  document.body.append(container);

  try {
    await Effect.gen(function* () {
      yield* Layer.build(BrowserHost.mount(NotesApp, {}, container).pipe(Layer.provide(AppLayers)));
      yield* Effect.promise(async () => {
        await page.getByLabelText("Note title", { exact: true }).fill("  Browser\nnote  ");
        await page.getByRole("button", { name: "Create note", exact: true }).click();
        await expect
          .element(page.getByRole("button", { name: "Browser note", exact: true }))
          .toBeVisible();
        await expect.element(page.getByLabelText("Rename title")).toHaveValue("Browser\nnote");
        await page.getByLabelText("Rename title").fill("Browser\nrenamed");
        await page.getByRole("button", { name: "Save title", exact: true }).click();
        await expect
          .element(page.getByRole("button", { name: "Browser renamed", exact: true }))
          .toBeVisible();
      });
      const client = yield* NotesClient;
      const notes = yield* client.list;
      const note = notes.find((item) => item.title === "Browser\nrenamed");

      if (!note) {
        return yield* Effect.die("Browser note missing");
      }
      const conflictWarning =
        "This note changed elsewhere. Your draft is preserved; review the current revision before saving again.";
      const remote = yield* client.rename({ ...note, title: "Changed outside this editor" });
      expect(remote.revision).toBe(3);
      yield* Effect.promise(async () => {
        await page.getByLabelText("Rename title").fill("My preserved draft");
        await page.getByRole("button", { name: "Save title", exact: true }).click();
        await expect.element(page.getByRole("status")).toHaveTextContent(conflictWarning);
        await expect.element(page.getByLabelText("Rename title")).toHaveValue("My preserved draft");
        await expect.element(page.getByText("Editing revision 3", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Save title", exact: true }).click();
        await expect
          .element(page.getByRole("button", { name: "My preserved draft", exact: true }))
          .toBeVisible();
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect
          .element(page.getByRole("status"))
          .toHaveTextContent(
            "Refreshed. Inspect the authoritative notes before repeating an uncertain write.",
          );
        await expect.element(page.getByText("Editing revision 4", { exact: true })).toBeVisible();
      });
      const latest = yield* client.rename({
        ...remote,
        revision: NoteRevision.make(4),
        title: "Latest title",
      });
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      const editor = page.getByLabelText("Rename title");
      yield* Effect.promise(async () => {
        await refresh.click();
        await expect.element(editor).toHaveValue("Latest title");
        await editor.fill("Local draft");
      });
      yield* client.rename({ ...latest, title: "Concurrent title" });
      yield* Effect.promise(async () => {
        await refresh.click();
        await expect.element(page.getByRole("status")).toHaveTextContent(conflictWarning);
        await expect.element(editor).toHaveValue("Local draft");
        await expect
          .element(page.getByText("Draft based on revision 5", { exact: true }))
          .toBeVisible();
        await expect.element(page.getByText("Editing revision 6", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Save title", exact: true }).click();
        await expect.element(page.getByText("Editing revision 7", { exact: true })).toBeVisible();
      });
    }).pipe(
      Effect.provide(notesHttpLayer(`${location.origin}/rpc`)),
      Effect.scoped,
      Effect.runPromise,
    );
  } finally {
    container.remove();
  }
});
