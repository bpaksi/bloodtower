import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@dark-tower/stage-player/styles/stage-player.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gamefoundry",
  description: "Pack, character, story and asset authoring for Bloodtower.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
