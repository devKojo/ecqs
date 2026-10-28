// Number of API requests currently in flight, shared across the app (SSR-safe via useState). GlobalLoading
// reads it; useApi increments it around every request.
export function useRequestActivity() {
  const pending = useState("ecqs-pending-requests", () => 0);

  async function track<T>(work: () => Promise<T>): Promise<T> {
    pending.value += 1;
    try {
      return await work();
    } finally {
      pending.value = Math.max(0, pending.value - 1);
    }
  }

  return { pending, track };
}
