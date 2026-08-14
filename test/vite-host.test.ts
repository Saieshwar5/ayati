import assert from "node:assert/strict";
import test from "node:test";
import { surfaceContentSecurityPolicy } from "../src/surface-server.js";
import { webConfig } from "../src/vite-host.js";

test("browser WebSocket uses a trusted Vite proxy without exposing its token", () => {
  const config = webConfig({
    projectRoot: process.cwd(),
    token: "private-launch-token",
  });
  const server = config.server;
  assert(server !== undefined);
  assert.equal(config.define, undefined);
  const proxy = server.proxy?.["/ws"];
  assert(typeof proxy === "object" && proxy !== null);
  if (typeof proxy !== "object" || proxy === null) return;
  assert.equal(proxy.target, "ws://127.0.0.1:8787");
  assert.equal(proxy.ws, true);
  assert.equal(proxy.rewrite?.("/ws"), "/ws?token=private-launch-token");
});

test("browser and plain surface policies accept both safe loopback aliases", () => {
  const options = {
    projectRoot: process.cwd(),
    token: "token",
  };
  const hostHeaders = webConfig(options).server?.headers;
  assert(typeof hostHeaders === "object" && hostHeaders !== null);
  assert.match(String(hostHeaders["Content-Security-Policy"]), /http:\/\/localhost:5173/);
  assert.match(surfaceContentSecurityPolicy(3000), /http:\/\/localhost:3000/);
  assert.match(surfaceContentSecurityPolicy(3000), /connect-src 'none'/);
});

test("browser host can target an isolated local daemon and surface", () => {
  const config = webConfig({
    projectRoot: process.cwd(),
    token: "token",
    webPort: 3100,
    surfacePort: 5273,
    daemonPort: 8887,
  });
  const proxy = config.server?.proxy?.["/ws"];
  assert(typeof proxy === "object" && proxy !== null);
  if (typeof proxy !== "object" || proxy === null) return;
  assert.equal(proxy.target, "ws://127.0.0.1:8887");
  assert.match(String(config.server?.headers?.["Content-Security-Policy"]), /127\.0\.0\.1:5273/);
});
