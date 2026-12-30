import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NYX Finance",
    short_name: "NYX Finance",
    description:
      "Global B2B payment collection, multi-provider reconciliation, invoicing, and financial operations.",
    start_url: "/dashboard/overview",
    display: "standalone",
    background_color: "#F7F8FA",
    theme_color: "#635BFF",
    icons: [
      {
        src: "/nyx-logo.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
