import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusDesk Management System",
    short_name: "CampusDesk",
    description: "Multi-school educational operations platform.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f766e",
    categories: ["education", "productivity"],
  };
}
