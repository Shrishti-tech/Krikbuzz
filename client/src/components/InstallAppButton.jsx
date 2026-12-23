import { useEffect, useState } from "react";
import { Download } from "lucide-react";

function isInstalled() {
  return window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

export default function InstallAppButton() {
  const [promptEvent, setPromptEvent] = useState(null);
  const [installed, setInstalled] = useState(() => isInstalled());

  useEffect(() => {
    const onPrompt = (event) => {
      event.preventDefault();
      setPromptEvent(event);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === "accepted") setInstalled(true);
    setPromptEvent(null);
  }

  if (installed) return null;
  if (promptEvent) {
    return <button type="button" className="button button-outline button-small" onClick={install}><Download size={15} /> Install Krikbuzz</button>;
  }
  return (
    <details className="pwa-install-help">
      <summary aria-label="Show manual app installation instructions">Install help</summary>
      <div role="note">
        <strong>Install Krikbuzz Live</strong>
        <p>In your browser menu, choose “Install app” or “Add to Home Screen”. On iPhone or iPad, use Share, then “Add to Home Screen”.</p>
      </div>
    </details>
  );
}
