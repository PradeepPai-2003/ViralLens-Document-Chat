import type { NextConfig } from "next";

function resolveBackendBaseUrl(): string | null {
  const raw = process.env.BACKEND_URL?.trim();
  if (!raw) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("BACKEND_URL must be a valid http or https URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("BACKEND_URL must use http or https protocol");
  }

  return parsed.toString().replace(/\/$/, "");
}

const backendBaseUrl = resolveBackendBaseUrl();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    if (!backendBaseUrl) {
      return [];
    }

    return [
      {
        source: "/api/:path*",
        destination: `${backendBaseUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
