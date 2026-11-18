import type { ReactNode } from "react";
import { AppShell } from "@/components/shell";

/** Everything under (app) requires a signed-in user and shows the app shell. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
