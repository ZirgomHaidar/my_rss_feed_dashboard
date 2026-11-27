import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingExcludes: {
    "*": ["./.venv/**/*", "./public/feed.xml", "./public/atom.xml"],
  },
};

export default nextConfig;
