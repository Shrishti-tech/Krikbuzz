import { useEffect, useRef } from "react";
import { useLiveMatchStore } from "../store/liveMatchStore";

function getWebSocketUrl(matchId) {
  const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:5000/api";
  const parsed = new URL(apiUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  parsed.pathname = "/ws";
  parsed.search = "";
  parsed.hash = "";
  parsed.searchParams.set("matchId", matchId);
  return parsed;
}

export function useLiveMatch(matchId = "demo") {
  const socketRef = useRef(null);
  const reconnectRef = useRef(null);
  const attemptRef = useRef(0);
  const unmountedRef = useRef(false);
  const setConnectionState = useLiveMatchStore((state) => state.setConnectionState);
  const applyDelivery = useLiveMatchStore((state) => state.applyDelivery);
  const lastSeq = useLiveMatchStore((state) => state.lastSeq);

  useEffect(() => {
    unmountedRef.current = false;

    async function catchUp() {
      setConnectionState("Catching up");
      const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:5000/api";
      const since = useLiveMatchStore.getState().lastSeq;
      try {
        const response = await fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}?`);
        if (response.ok) {
          const snapshot = await response.json();
          if (snapshot?.scoreboard) {
            useLiveMatchStore.setState({ scoreboard: snapshot.scoreboard });
          }
        }
      } catch {
        // Snapshot failure is recovered by replay over WebSocket.
      }
      connect(since);
    }

    function connect(since) {
      if (unmountedRef.current) return;
      setConnectionState(attemptRef.current === 0 ? "Connecting" : "Reconnecting");
      const url = getWebSocketUrl(matchId);
      url.searchParams.set("since", String(since));
      const socket = new WebSocket(url.toString());
      socketRef.current = socket;

      socket.onopen = () => {
        attemptRef.current = 0;
        setConnectionState("Live");
      };
      socket.onmessage = (event) => {
        try {
          const delivery = JSON.parse(event.data);
          if (delivery.type !== "ball") return;
          const state = useLiveMatchStore.getState();
          const expected = state.lastSeq + 1;
          if (delivery.seq > expected) {
            setConnectionState("Catching up");
            socket.close();
            return;
          }
          applyDelivery(delivery);
        } catch {
          setConnectionState("Offline");
        }
      };
      socket.onclose = () => {
        if (unmountedRef.current) return;
        setConnectionState("Reconnecting");
        const attempt = attemptRef.current++;
        const delay = Math.min(30000, 500 * (2 ** attempt));
        const jitter = Math.floor(Math.random() * 250);
        reconnectRef.current = window.setTimeout(() => {
          catchUp();
        }, delay + jitter);
      };
      socket.onerror = () => {
        setConnectionState("Offline");
      };
    }

    catchUp();
    return () => {
      unmountedRef.current = true;
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
      if (socketRef.current) socketRef.current.close();
      socketRef.current = null;
    };
  }, [matchId, applyDelivery, setConnectionState]);

  useEffect(() => {
    if (!lastSeq) return;
  }, [lastSeq]);

  return useLiveMatchStore;
}
