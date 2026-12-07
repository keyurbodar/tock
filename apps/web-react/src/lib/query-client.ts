import { QueryClient } from "@tanstack/react-query"

/**
 * Singleton TanStack QueryClient tuned for Tock's push-invalidated DO architecture:
 * - `staleTime: Infinity`: zero speculative refetch storms while WebSocket is open,
 *   because every SQLite store mutation pushes `domain.changed` immediately.
 * - `refetchOnReconnect`: handled centrally by `live-sync.ts` on `rpc.stateRef -> "open"`.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 10 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    mutations: {
      retry: 0,
    },
  },
})
