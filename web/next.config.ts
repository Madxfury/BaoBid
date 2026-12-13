import type { NextConfig } from "next";

/*
 * Browser safety headers on every page and API answer. Vercel adds HTTPS-only
 * (Strict-Transport-Security) by itself.
 */
const securityHeaders = [
  // no other site may show these pages inside a frame (stops click-jacking the admin)
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  // a file is only ever treated as the type the server says it is
  { key: "X-Content-Type-Options", value: "nosniff" },
  // other sites see only "baobid...", never the page or its query
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // the site never needs the camera, microphone or location
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
