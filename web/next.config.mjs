export default {
  output: process.env.VERCEL === "1" ? undefined : "standalone",
  async rewrites() {
    if (process.env.VERCEL === "1") return [];
    return [
      {
        source: "/api/:path*",
        destination:
          (process.env.API_INTERNAL_URL || "http://127.0.0.1:8000") +
          "/api/:path*",
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};
