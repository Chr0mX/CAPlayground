/** @type {import('next').NextConfig} */
const nextConfig = {
  // `next dev` only: allow opening the dev server from this PC's private LAN address.
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*', ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`)],

  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
