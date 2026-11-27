export default function manifest() {
  return {
    name: "KeySinc Attendance",
    short_name: "KeySinc",
    description: "Attendance management by KeySinc Solutions.",
    start_url: "/",
    display: "standalone",
    background_color: "#064E3B",
    theme_color: "#064E3B",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  };
}
