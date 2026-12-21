import { NoteRevision } from "@repo/core/contract";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BrowserHost } from "effect/ui/html";
import { page, userEvent } from "vitest/browser";
import { expect, test } from "vitest";
import { NotesClient } from "../apps/web/src/client.ts";
import { notesHttpLayer } from "../apps/web/src/http.ts";
import { NotesApp } from "../apps/web/src/NotesApp.ts";
import { AppLayers } from "../apps/web/src/handlers.ts";

// The direct client and the UI share one transport. Tests can seed data before mounting.
const notesPage = (container: HTMLElement) =>
  Effect.gen(function* () {
    const services = yield* Layer.build(
      AppLayers.pipe(Layer.provideMerge(notesHttpLayer(`${location.origin}/rpc`))),
    );
    return {
      client: Context.get(services, NotesClient),
      mount: Layer.build(BrowserHost.mount(NotesApp, {}, container)).pipe(
        Effect.provideContext(services),
      ),
    };
  });

test("browser creates, renames, resolves a conflict, and refreshes over real RPC", async () => {
  const container = document.createElement("div");
  document.body.append(container);

  try {
    await Effect.gen(function* () {
      const { client, mount } = yield* notesPage(container);
      yield* mount;
      yield* Effect.promise(async () => {
        const title = page.getByLabelText("Note title", { exact: true });
        await title.fill("x".repeat(121));
        await expect
          .element(page.getByRole("button", { name: "Create note", exact: true }))
          .toBeDisabled();
        await expect
          .element(page.getByRole("alert"))
          .toHaveTextContent("Use a title between 1 and 120 characters.");
        await title.fill("  Browser");
        await userEvent.keyboard("{Enter}note  ");
        await expect.element(title).toHaveValue("  Browser\nnote  ");
        await userEvent.tab();
        await expect
          .element(page.getByRole("button", { name: "Create note", exact: true }))
          .toHaveFocus();
        await userEvent.keyboard("{Enter}");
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
        await editor.fill("Keep this edit");
        await page.getByLabelText("Note title", { exact: true }).fill("Second note");
        await page.getByRole("button", { name: "Create note", exact: true }).click();
        const second = page.getByRole("button", { name: "Second note", exact: true });
        await expect.element(second).toBeDisabled();
        await expect.element(editor).toHaveValue("Keep this edit");
        await page.getByRole("button", { name: "Discard changes" }).click();
        await second.click();
        await expect.element(editor).toHaveValue("Second note");
      });
    }).pipe(Effect.scoped, Effect.runPromise);
  } finally {
    container.remove();
  }
});

test("a lost create reply blocks writes until a successful server refresh", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  let creates = 0;
  let offline = false;
  const lostReply: typeof fetch = async (input, init) => {
    const payload = await new Request(input, init).text();
    if (payload.includes("One committed note")) {
      creates++;
      const response = await fetch(input, init);
      await response.text();
      offline = true;
      throw new TypeError("Connection lost after commit");
    }
    if (offline) {
      throw new TypeError("Offline");
    }
    return fetch(input, init);
  };
  try {
    await Effect.gen(function* () {
      const { client, mount } = yield* notesPage(container);
      yield* client.create("Edit before losing the reply");
      yield* mount;
      yield* Effect.promise(async () => {
        await page.getByRole("button", { name: "Edit before losing the reply" }).click();
        const save = page.getByRole("button", { name: "Save title" });
        await page.getByLabelText("Rename title").fill("Keep while offline");
        const create = page.getByRole("button", { name: "Create note", exact: true });
        const refresh = page.getByRole("button", { name: "Refresh", exact: true });
        const status = page.getByRole("status");
        await page.getByLabelText("Note title", { exact: true }).fill("One committed note");
        await create.click();
        await expect
          .element(status)
          .toHaveTextContent(
            "The write outcome is uncertain. Refresh and inspect the notes before trying again.",
          );
        await expect.element(create).toBeDisabled();
        await expect.element(save).toBeDisabled();
        await refresh.click();
        await expect
          .element(status)
          .toHaveTextContent(
            "Refresh failed. Check the local server and refresh again before writing.",
          );
        await expect.element(create).toBeDisabled();
        await expect.element(save).toBeDisabled();
        offline = false;
        await refresh.click();
        await expect
          .element(page.getByRole("button", { name: "One committed note", exact: true }))
          .toBeVisible();
        await expect.element(create).toBeEnabled();
        await expect.element(save).toBeEnabled();
        await expect.element(page.getByLabelText("Rename title")).toHaveValue("Keep while offline");
        expect(creates).toBe(1);
      });
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, lostReply),
      Effect.scoped,
      Effect.runPromise,
    );
  } finally {
    container.remove();
  }
});
