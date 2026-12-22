import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Zapiloto — seu copiloto de vendas no WhatsApp",
    short_name: "Zapiloto",
    description:
      "CRM com WhatsApp integrado, automações visuais, chatbot IA e pipeline de vendas.",
    start_url: "/",
    display: "standalone",
    background_color: "#020617",
    theme_color: "#020617",
    icons: [
      {
        src: "/icon",
        sizes: "32x32",
        type: "image/png",
      },
    ],
  };
}
