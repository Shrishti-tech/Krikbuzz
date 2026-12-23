import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { api } from "../services/api";

function decodeApplicationServerKey(key) {
  const padding = "=".repeat((4 - key.length % 4) % 4);
  const base64 = `${key.replace(/-/g, "+").replace(/_/g, "/")}${padding}`;
  const raw = atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

export default function WicketNotifications({ matchId }) {
  const [config, setConfig] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [serverEnabled, setServerEnabled] = useState(false);
  const [permission, setPermission] = useState(() => window.Notification?.permission || "default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const supported = Boolean(
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
  const enabled = Boolean(subscription && serverEnabled);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get("/push/config"),
      api.get(`/push/matches/${encodeURIComponent(matchId)}/subscription`)
    ]).then(async ([configResponse, statusResponse]) => {
      if (!active) return;
      setConfig(configResponse.data);
      setServerEnabled(Boolean(statusResponse.data.enabled));
      setPermission(window.Notification?.permission || "default");
      if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.ready;
        const current = await registration.pushManager?.getSubscription();
        if (active) setSubscription(current || null);
      }
    }).catch(() => {
      if (active) setError("Notification preferences could not be loaded.");
    });
    return () => { active = false; };
  }, [matchId]);

  async function enable() {
    if (!supported || !config?.enabled || busy) return;
    setBusy(true);
    setError("");
    try {
      let nextPermission = window.Notification.permission;
      if (nextPermission === "default") nextPermission = await window.Notification.requestPermission();
      setPermission(nextPermission);
      if (nextPermission !== "granted") {
        setError(nextPermission === "denied"
          ? "Notifications are blocked in browser settings."
          : "Notification permission was not granted.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const current = await registration.pushManager.getSubscription();
      const created = current || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeApplicationServerKey(config.publicKey)
      });
      await api.put(`/push/matches/${encodeURIComponent(matchId)}/subscription`, {
        subscription: created.toJSON()
      });
      setSubscription(created);
      setServerEnabled(true);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Wicket notifications could not be enabled.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!subscription || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.delete(`/push/matches/${encodeURIComponent(matchId)}/subscription`, {
        data: { endpoint: subscription.endpoint }
      });
      setServerEnabled(false);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Wicket notifications could not be disabled.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mc-card wicket-notifications" aria-labelledby="wicket-notifications-heading">
      <h2 id="wicket-notifications-heading">Wicket notifications</h2>
      <p>Get a browser notification when a wicket falls in this match. You can turn it off at any time.</p>
      {!supported
        ? <p className="notification-note">This browser or connection does not support push notifications.</p>
        : !config?.enabled
          ? <p className="notification-note">Push notifications are not configured on this server yet.</p>
          : (
            <button type="button" className="button button-outline button-small" onClick={enabled ? disable : enable} disabled={busy}>
              {enabled ? <BellOff size={15} /> : <Bell size={15} />}
              {busy ? "Updating…" : enabled ? "Turn off notifications" : "Enable wicket notifications"}
            </button>
          )}
      {permission === "denied" && <p className="notification-note">Notifications are blocked in browser settings.</p>}
      {error && <p className="phase4-error" role="alert">{error}</p>}
    </section>
  );
}
