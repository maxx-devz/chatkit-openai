/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Include the public PostgreSQL CA in serverless function bundles.
  outputFileTracingIncludes: { '/*': ['./config/database/*.crt'], '/api/admin/assistant': ['./docs/ADMIN_AI_ASSISTANT.md', './docs/AI_USAGE_MODEL_CONTROLS.md', './docs/CLIENT_DOCUMENTS_SETUP.md', './docs/OPENAI_USAGE_REPORTING.md', './docs/ADMIN_AUDIT.md', './docs/CHATKIT_SETUP.md', './docs/AI_CREDITS.md'] },
  // Keep same-origin debugger rewrites on the original host. Normalization
  // otherwise changes 127.0.0.1 to localhost, which can become an IPv6 proxy.
  skipProxyUrlNormalize: true,
  async redirects() {
    return [
      {
        source: "/api/employee/:path*",
        destination: "/api/internal/:path*",
        permanent: false,
      },
      {
        source: "/employee/:path*",
        destination: "/internal/:path*",
        permanent: false,
      },
    ];
  },
  async headers() {
    const headers = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
    ];

    if (process.env.NODE_ENV === "production") {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains",
      });
    }

    return [{ source: "/:path*", headers }];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
