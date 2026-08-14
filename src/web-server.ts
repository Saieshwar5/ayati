import { timingSafeEqual } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import type { LocalSession } from "./session.js";
import { parseClientMessage, type ServerMessage } from "./web-protocol.js";

export interface WebServerOptions {
  session: LocalSession;
  token: string;
  host?: string;
  port?: number;
  allowedOrigins?: readonly string[];
}

export interface RunningWebServer {
  host: string;
  port: number;
  close(): Promise<void>;
}

export async function startWebServer(options: WebServerOptions): Promise<RunningWebServer> {
  const host = options.host ?? "127.0.0.1";
  const allowedOrigins = new Set(options.allowedOrigins ?? [
    "http://127.0.0.1:3000",
    "http://localhost:3000",
  ]);
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ status: "ok" }));
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain" });
    response.end("Not found\n");
  });
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  const webSockets = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    perMessageDeflate: false,
  });
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${host}`);
    const authorized = url.pathname === "/ws"
      && typeof request.headers.origin === "string"
      && allowedOrigins.has(request.headers.origin)
      && equalToken(url.searchParams.get("token") ?? "", options.token);
    if (!authorized) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      webSockets.emit("connection", webSocket, request);
    });
  });

  webSockets.on("connection", (socket) => connectSocket(socket, options.session));
  await listen(server, options.port ?? 8787, host);
  const address = server.address() as AddressInfo;
  return {
    host,
    port: address.port,
    close: async () => {
      for (const socket of webSockets.clients) socket.terminate();
      webSockets.close();
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

function connectSocket(socket: WebSocket, session: LocalSession): void {
  const send = (message: ServerMessage): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const unsubscribe = session.subscribe(send);
  send(session.snapshot());
  socket.on("message", (data, binary) => {
    if (binary) {
      send({ type: "error", code: "invalid_message", message: "Binary messages are unsupported." });
      return;
    }
    try {
      const message = parseClientMessage(data.toString());
      void session.handle(message, send).catch((error: unknown) => {
        send({ type: "error", code: "server_error", message: errorMessage(error) });
      });
    } catch (error) {
      send({ type: "error", code: "invalid_message", message: errorMessage(error) });
    }
  });
  socket.once("close", unsubscribe);
}

function equalToken(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function listen(server: HttpServer, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
}

function closeServer(server: HttpServer): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error === undefined ? resolve() : reject(error));
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
