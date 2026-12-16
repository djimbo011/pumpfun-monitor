import { EngineHost } from "./host.ts";
import type { HostCommand, HostEvent } from "./protocol.ts";

// The app's TypeScript project uses the DOM library, where `self` is a Window; this is the subset
// of the dedicated worker scope the host needs.
const scope = globalThis as unknown as {
  postMessage(message: HostEvent): void;
  addEventListener(type: "message", listener: (event: MessageEvent<HostCommand>) => void): void;
};

const host = new EngineHost((event) => scope.postMessage(event));
scope.addEventListener("message", (event) => host.handle(event.data));
