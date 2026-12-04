import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "3rdEye",
    short_name: "3rdEye",
    description: "Your to-dos, memory and AI agents in one place",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#060918",
    theme_color: "#060918",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Capture", url: "/capture" },
      { name: "To-dos", url: "/todos" },
    ],
  };
}
