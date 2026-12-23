import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { registerSW } from "virtual:pwa-register";

export default function PwaRuntime() {
  const [updateSW, setUpdateSW] = useState(null);
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined;
    const update = registerSW({
      immediate: true,
      onNeedRefresh() {
        setUpdateReady(true);
      }
    });
    setUpdateSW(() => update);
    return undefined;
  }, []);

  if (!updateReady) return null;
  return (
    <aside className="pwa-update" role="status" aria-live="polite">
      <span>A new Krikbuzz version is ready.</span>
      <button type="button" className="button button-green button-small" onClick={() => updateSW?.(true)}>
        <RefreshCw size={14} /> Refresh
      </button>
      <button type="button" className="pwa-update-dismiss" aria-label="Dismiss update notice" onClick={() => setUpdateReady(false)}>
        <X size={16} />
      </button>
    </aside>
  );
}
