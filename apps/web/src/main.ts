import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { NotesApp } from "./NotesApp.ts";
import { AppLayers } from "./handlers.ts";
import { notesHttpLayer } from "./http.ts";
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
