import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { NotesApp, AppLayers } from "./NotesApp.ts";
import { notesHttpLayer } from "./client.ts";
import "./style.css";

const container = document.getElementById("app");

if (!container) {
  throw new Error("Missing application root.");
}

const services = AppLayers.pipe(Layer.provide(notesHttpLayer(`${location.origin}/rpc`)));

BrowserHost.mount(NotesApp, {}, container).pipe(
  Layer.provide(services),
  Layer.launch,
  Effect.runFork,
);
