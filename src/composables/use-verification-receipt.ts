/**
 * useVerificationReceipt — loads `data/{register}/verification.json`.
 *
 * The receipt is the build's own statement about one register (issue #338):
 * counts, provenance, the PROV run id, and the sha256 of the published
 * index/manifest. A dataset built before the receipt existed answers 404 —
 * that is the honest `null` state the panel renders as "no receipt", never
 * a load error.
 */
import { ref, watch, type Ref } from 'vue';
import type { VerificationReceipt } from '../adapters/wire';

export function useVerificationReceipt(
  registerId: Ref<string> | (() => string),
  baseUrl: string = import.meta.env.BASE_URL,
) {
  const receipt = ref<VerificationReceipt | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);

  const resolved = typeof registerId === 'function' ? registerId() : registerId.value;

  async function load(id: string) {
    if (!id) return;
    loading.value = true;
    error.value = null;
    try {
      const resp = await fetch(`${baseUrl}data/${id}/verification.json`);
      if (resp.ok) {
        receipt.value = await resp.json() as VerificationReceipt;
      } else {
        receipt.value = null;
      }
    } catch (e: unknown) {
      receipt.value = null;
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  if (typeof registerId === 'function') {
    // Re-fetch on app boot only; callers can call reload() to refresh.
    load(resolved);
  } else {
    watch(registerId, id => load(id), { immediate: true });
  }

  function reload() {
    const id = typeof registerId === 'function' ? registerId() : registerId.value;
    load(id);
  }

  return { receipt, loading, error, reload };
}
