const apiTarget = (process.env.VITE_API_TARGET || process.env.API_TARGET || "http://127.0.0.1:8000").replace(/\/$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Production builds write to a separate directory so `next build` cannot overwrite
  // the files that a running `next dev` server is serving from `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // Keep the existing client API paths. Requests to /api are forwarded to FastAPI.
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
