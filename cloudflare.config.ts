import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./worker/entry.ts" with { type: "cf-worker" };

// A preview build cannot access provider credentials.
const domain = process.env.SITE_DOMAIN;
const preview = process.env.PUBLIC_PREVIEW === "1";
const credential = () => (preview ? bindings.text("") : bindings.secret());

export default defineConfig((ctx) => ({
  worker: {
    name: process.env.WORKER_NAME || "ask-in-public",
    entrypoint,
    workersDev: true,
    domains: domain ? [domain, "www." + domain] : undefined,
    exports: { Conversation: exports.durableObject({ storage: "sqlite" }) },
    compatibilityDate: "2026-12-30",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*", "/", "/t/*", "/sponsor", "/account"],
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 0.02 },
    },
    env: {
      ASSETS: bindings.assets(),
      PUBLIC_PREVIEW: bindings.text(preview ? "1" : "0"),
      TEST_ACCESS_HASH: bindings.text(process.env.TEST_ACCESS_HASH ?? ""),
      DB: bindings.d1({
        name: "ask-in-public",
        id:
          ctx.mode === "development"
            ? "f6daffc7-c19c-452f-8d58-5df2b192a570"
            : process.env.D1_DATABASE_ID,
      }),
      LIMIT: bindings.rateLimit({
        namespace: "3101",
        simple: { limit: 12, period: 60 },
      }),
      ORIGIN: credential(),
      STRIPE_SECRET_KEY: credential(),
      STRIPE_WEBHOOK_SECRET: credential(),
      AI: bindings.ai({ dev: { remote: false } }),
      X_CLIENT_ID: credential(),
      X_CLIENT_SECRET: credential(),
      X_BEARER_TOKEN: credential(),
    },
  },
}));
