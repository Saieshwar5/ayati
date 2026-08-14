import { createServer, type Server, type ServerResponse } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

export interface SurfaceServerOptions {
  versionsRoot: string;
  initialUrl?: string;
  port?: number;
  webPort?: number;
}

export interface RunningSurfaceServer {
  httpServer: Server;
  port: number;
  close(): Promise<void>;
}

export async function startSurfaceServer(options: SurfaceServerOptions): Promise<RunningSurfaceServer> {
  const server = createServer((request, response) => {
    void handleRequest(request.method ?? "GET", request.url ?? "/", response, options)
      .catch(() => send(response, 500, "text/plain; charset=utf-8", "Surface server error."));
  });
  const port = options.port ?? 5173;
  await new Promise<void>((resolveListen, reject) => {
    const failed = (error: Error) => reject(error);
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      resolveListen();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("surface server has no TCP address");
  return {
    httpServer: server,
    port: address.port,
    close: () => new Promise<void>((resolveClose, reject) => {
      server.close((error) => error === undefined ? resolveClose() : reject(error));
    }),
  };
}

async function handleRequest(
  method: string,
  requestUrl: string,
  response: ServerResponse,
  options: SurfaceServerOptions,
): Promise<void> {
  if (method !== "GET" && method !== "HEAD") {
    send(response, 405, "text/plain; charset=utf-8", "Method not allowed.");
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, "http://127.0.0.1").pathname);
  } catch {
    send(response, 400, "text/plain; charset=utf-8", "Invalid surface path.");
    return;
  }

  if (pathname === "/" && options.initialUrl !== undefined) {
    response.writeHead(302, {
      Location: new URL(options.initialUrl).pathname,
      "Cache-Control": "no-store",
    });
    response.end();
    return;
  }

  const permanent = /^\/__ayati\/spaces\/([a-z0-9][a-z0-9-]{0,63})\/(\d+)\/(.*)$/.exec(pathname);
  if (permanent === null) {
    send(response, 404, "text/plain; charset=utf-8", "Surface not found.");
    return;
  }
  const spaceId = permanent[1];
  const revision = positiveInteger(permanent[2]);
  if (spaceId === undefined || revision === null) {
    send(response, 404, "text/plain; charset=utf-8", "Surface not found.");
    return;
  }
  const root = join(options.versionsRoot, spaceId, String(revision));
  const file = await resolveStaticFile(root, permanent[3] || "index.html");
  if (file === null) {
    send(response, 404, "text/plain; charset=utf-8", "Surface not found.");
    return;
  }
  let body = await readFile(file);
  if (extname(file).toLowerCase() === ".html") {
    const html = body.toString("utf8");
    if (!/<head(?:\s|>)/i.test(html)) {
      send(response, 500, "text/plain; charset=utf-8", "Surface is missing a head element.");
      return;
    }
    body = Buffer.from(injectBridge(html, revision, options.webPort ?? 3000));
  }
  sendBuffer(response, method, 200, mimeType(file), body, true, options.webPort ?? 3000);
}

async function resolveStaticFile(root: string, relative: string): Promise<string | null> {
  try {
    const realRoot = await realpath(root);
    let candidate = resolve(realRoot, relative);
    if (candidate !== realRoot && !candidate.startsWith(`${realRoot}${sep}`)) return null;
    if ((await stat(candidate)).isDirectory()) candidate = join(candidate, "index.html");
    const realFile = await realpath(candidate);
    if (realFile !== realRoot && !realFile.startsWith(`${realRoot}${sep}`)) return null;
    if (!(await stat(realFile)).isFile()) return null;
    return realFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function surfaceContentSecurityPolicy(webPort: number): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'none'",
    `frame-ancestors http://127.0.0.1:${webPort} http://localhost:${webPort}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

function sendBuffer(
  response: ServerResponse,
  method: string,
  status: number,
  type: string,
  body: Buffer,
  immutable: boolean,
  webPort: number,
): void {
  response.writeHead(status, {
    "Content-Type": type,
    "Content-Length": body.byteLength,
    "Content-Security-Policy": surfaceContentSecurityPolicy(webPort),
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  response.end(method === "HEAD" ? undefined : body);
}

function mimeType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".html": return "text/html; charset=utf-8";
    case ".js": return "text/javascript; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".svg": return "image/svg+xml";
    case ".json": return "application/json; charset=utf-8";
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".ico": return "image/x-icon";
    case ".woff": return "font/woff";
    case ".woff2": return "font/woff2";
    default: return "application/octet-stream";
  }
}

function injectBridge(html: string, revision: number, webPort: number): string {
  const bridge = `<script>(()=>{let failed=false,ready=false;const listeners=new Set(),pending=new WeakSet();const origin=(()=>{try{const u=new URL(document.referrer);return((u.hostname==='127.0.0.1'||u.hostname==='localhost')&&u.port==='${webPort}')?u.origin:'http://127.0.0.1:${webPort}'}catch{return'http://127.0.0.1:${webPort}'}})();const post=value=>parent.postMessage(value,origin);const send=(type,detail)=>post({type,revision:${revision},detail:String(detail||'').slice(0,500)});const emit=(action,target)=>post({type:'ayati.surface.interaction',action,target});const markReady=()=>{if(ready||failed)return;ready=true;send('ayati.surface.ready','ready')};const api=Object.freeze({onActivity(listener){if(typeof listener!=='function')throw new TypeError('activity listener must be a function');listeners.add(listener);post({type:'ayati.surface.activity.request'});return()=>listeners.delete(listener)},emitInteraction(action,target){if(action==='agent.request')throw new TypeError('agent.request requires a trusted next-step click');if(typeof action!=='string'||!target||typeof target.id!=='string')throw new TypeError('invalid surface interaction');emit(action,target)},ready(){requestAnimationFrame(()=>requestAnimationFrame(markReady))}});Object.defineProperty(window,'Ayati',{value:api,writable:false,configurable:false});addEventListener('click',event=>{const trigger=event.target instanceof Element?event.target.closest('[data-ayati-action]'):null;if(!trigger)return;const action=(trigger.getAttribute('data-ayati-action')||'').trim();const id=(trigger.getAttribute('data-ayati-id')||trigger.id||'').trim();if(!id)return;if(action==='chat.open'){event.preventDefault();const context=(trigger.getAttribute('data-ayati-context')||'').trim().slice(0,500);const placeholder=(trigger.getAttribute('data-ayati-placeholder')||'').trim().slice(0,160);emit(action,{id,component:'ChatTrigger',data:{context,placeholder}});return}if(action==='agent.request'&&event.isTrusted&&!pending.has(trigger)){event.preventDefault();const request=(trigger.getAttribute('data-ayati-request')||'').trim().slice(0,2000);const context=(trigger.getAttribute('data-ayati-context')||'').trim().slice(0,500);if(!request||!context)return;pending.add(trigger);setTimeout(()=>pending.delete(trigger),1500);emit(action,{id,component:'NextStep',data:{request,context}})}});addEventListener('message',event=>{if(event.origin!==origin||!event.data||event.data.type!=='ayati.surface.activity')return;for(const listener of listeners){try{listener(event.data.activity)}catch(error){failed=true;send('ayati.surface.error',error)}}});addEventListener('error',event=>{failed=true;send('ayati.surface.error',event.message||'Surface runtime error')});addEventListener('unhandledrejection',event=>{failed=true;send('ayati.surface.error',event.reason||'Surface promise rejected')});addEventListener('load',()=>requestAnimationFrame(()=>requestAnimationFrame(markReady)))})();</script>`;
  return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${bridge}`);
}

function positiveInteger(value: string | undefined): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function send(response: ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, {
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}
