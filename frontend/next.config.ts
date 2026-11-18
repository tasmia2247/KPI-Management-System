import type { NextConfig } from "next";

// Where the Next.js server reaches the API. The browser never calls the API
// host directly: it calls /api/* on this origin and Next.js proxies it, so
// auth cookies stay first-party and no CORS setup is needed.
const API_URL = (process.env.API_URL ?? "http://localhost:3006").replace(/\/$/, "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  experimental: {
    // Screens are client-rendered behind a session check, so instant-navigation
    // validation is opt-in per segment rather than applied to every page.
    instantInsights: { validationLevel: "manual-warning" },
  },
  // Self-contained server bundle for deployment (node .next/standalone/server.js).
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
