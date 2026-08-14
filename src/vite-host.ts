import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { createServer, type InlineConfig, type ViteDevServer } from "vite";

export interface WebViteOptions {
  projectRoot: string;
  token: string;
  webPort?: number;
  surfacePort?: number;
  daemonPort?: number;
}

export async function startWebVite(options: WebViteOptions): Promise<ViteDevServer> {
  const server = await createServer(webConfig(options));
  await server.listen();
  return server;
}

export function webConfig(options: WebViteOptions): InlineConfig {
  const port = options.webPort ?? 3000;
  return {
    configFile: false,
    root: resolve(options.projectRoot, "web"),
    appType: "spa",
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      cors: false,
      proxy: {
        "/ws": {
          target: `ws://127.0.0.1:${options.daemonPort ?? 8787}`,
          ws: true,
          rewrite: () => `/ws?token=${encodeURIComponent(options.token)}`,
        },
      },
      headers: {
        "Content-Security-Policy": hostContentSecurityPolicy(port, options.surfacePort ?? 5173),
        "Cache-Control": "no-store",
      },
    },
  };
}

function hostContentSecurityPolicy(webPort: number, surfacePort: number): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ws://127.0.0.1:${webPort} ws://localhost:${webPort}`,
    `frame-src http://127.0.0.1:${surfacePort} http://localhost:${surfacePort}`,
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");
}
