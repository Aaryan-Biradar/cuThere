import withPWAInit from "@ducanh2912/next-pwa";

const withPWA = withPWAInit({
    dest: "public",
    disable: process.env.NODE_ENV === "development",
    register: true,
    skipWaiting: true,
    extendDefaultRuntimeCaching: true,
    workboxOptions: {
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith("/api/events"), handler: "NetworkOnly" }],
    },
});

/** @type {import('next').NextConfig} */
const nextConfig = {};

export default withPWA(nextConfig);
