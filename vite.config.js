import { defineConfig } from "vite";
import { handleApi } from "./server/api.js";
import { localDb } from "./server/local-db.mjs";
export default defineConfig({
  plugins: [
    {
      name: "hypertrade-demo-api",
      configureServer(server) {
        const db = localDb(".hypertrade-demo.sqlite");
        server.middlewares.use(async (req, res, next) => {
          if (!req.url.startsWith("/api/")) return next();
          try {
            let body = "";
            for await (const c of req) body += c;
            const host = req.headers.host;
            const headers = new Headers(req.headers);
            // Vite preview may run behind a trusted local relay; retain browser origin for same-site checks.
            const base = "http://" + host;
            const origin = headers.get("origin");
            if (
              origin &&
              (new URL(origin).host === host ||
                new URL(origin).host === req.headers["x-forwarded-host"])
            )
              headers.set("origin", base);
            const response = await handleApi(
              new Request(new URL(req.url, base), {
                method: req.method,
                headers,
                body: body || undefined,
              }),
              db,
            );
            res.writeHead(
              response.status,
              Object.fromEntries(response.headers),
            );
            res.end(await response.text());
          } catch {
            res.writeHead(500);
            res.end();
          }
        });
        server.httpServer?.once("close", () => db.close());
      },
    },
  ],
});
