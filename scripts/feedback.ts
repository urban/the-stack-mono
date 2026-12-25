import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

export async function loopbackPort() {
  await using probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing loopback port");
  }
  return address.port;
}

export async function waitFor<T>(description: string, check: () => Promise<T | undefined>) {
  const deadline = Date.now() + 20_000;
  do {
    const value = await check();
    if (value !== undefined) {
      return value;
    }
    await delay(150);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + description);
}
