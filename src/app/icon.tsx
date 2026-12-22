import { ImageResponse } from "next/og";

// Replaces the default Next.js favicon with the Zapiloto brand mark —
// violet rounded square + white "Z" monogram — matching the
// sidebar logo in `src/components/layout/sidebar.tsx`. Next.js renders
// this at build time and auto-injects <link rel="icon"> into <head>.
//
// This route takes precedence over src/app/favicon.ico, which is the
// Next.js default and can stay on disk harmlessly (or be removed).

// Node.js runtime (default): the OpenNext Cloudflare adapter does not
// bundle edge-runtime routes into the main server function.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#7c3aed", // primary (Hostinger-aligned purple)
          borderRadius: 6,
        }}
      >
        <span
          style={{
            color: "#ffffff",
            fontSize: 20,
            fontWeight: 900,
            lineHeight: 1,
          }}
        >
          Z
        </span>
      </div>
    ),
    { ...size },
  );
}
