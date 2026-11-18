import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "KPI Management System", template: "%s · KPI Management System" },
  description: "KRA/KPI management, weekly progress, verification, HR audit and performance reporting.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
