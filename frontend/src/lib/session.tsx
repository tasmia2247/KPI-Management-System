"use client";

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { api, ApiError } from "./api";
import type { AuthUser, Cycle } from "./types";

/**
 * Client-side data cache. Screens read through React Query, so moving between
 * pages reuses data already fetched instead of calling the API again:
 *  - ordinary data is fresh for 30 seconds;
 *  - reference data (cycles, library, master data, policy) for 5 minutes;
 *  - every mutation invalidates the queries it affects.
 */
function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        retry: (count, err) =>
          !(err instanceof ApiError && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  });
}

export const REFERENCE = { staleTime: 5 * 60_000 } as const;

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// ---- Authentication --------------------------------------------------------

interface Me {
  user: AuthUser;
  timezone: string;
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/auth/me"),
    staleTime: 60_000,
    retry: false,
  });
}

/** The signed-in user. Only call inside the authenticated app shell. */
export function useUser(): AuthUser {
  const { data } = useMe();
  if (!data) throw new Error("useUser called outside the authenticated shell");
  return data.user;
}

export function useLogout() {
  const client = useQueryClient();
  return useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      client.clear();
      // A full page load guarantees no cached data survives sign-out.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    }
  }, [client]);
}

// ---- Active evaluation cycle ------------------------------------------------

interface CycleContext {
  cycles: Cycle[];
  cycle: Cycle | null;
  setCycleId: (id: string) => void;
  isLoading: boolean;
}

const CycleCtx = createContext<CycleContext>({
  cycles: [],
  cycle: null,
  setCycleId: () => {},
  isLoading: true,
});

const STORAGE_KEY = "kpi.cycleId";

// The selected cycle is remembered per browser. Reading it through an external
// store keeps server and client renders consistent (null on the server).
const listeners = new Set<() => void>();
const selection = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  },
  read: () => window.localStorage.getItem(STORAGE_KEY),
  write(id: string) {
    window.localStorage.setItem(STORAGE_KEY, id);
    listeners.forEach((l) => l());
  },
};

/** Prefers the cycle people are working in: open, then under evaluation. */
function defaultCycle(cycles: Cycle[]): Cycle | null {
  const rank = ["OPEN", "UNDER_EVALUATION", "FINALISED", "CLOSED", "DRAFT"];
  return (
    [...cycles].sort(
      (a, b) =>
        rank.indexOf(a.status) - rank.indexOf(b.status) ||
        b.startDate.localeCompare(a.startDate),
    )[0] ?? null
  );
}

export function CycleProvider({ children }: { children: ReactNode }) {
  const { data: cycles = [], isLoading } = useQuery({
    queryKey: ["cycles"],
    queryFn: () => api.get<Cycle[]>("/cycles"),
    ...REFERENCE,
  });
  const selectedId = useSyncExternalStore(selection.subscribe, selection.read, () => null);
  const setCycleId = useCallback((id: string) => selection.write(id), []);

  const value = useMemo<CycleContext>(
    () => ({
      cycles,
      cycle: cycles.find((c) => c.id === selectedId) ?? defaultCycle(cycles),
      setCycleId,
      isLoading,
    }),
    [cycles, selectedId, setCycleId, isLoading],
  );
  return <CycleCtx.Provider value={value}>{children}</CycleCtx.Provider>;
}

export const useCycle = () => useContext(CycleCtx);
