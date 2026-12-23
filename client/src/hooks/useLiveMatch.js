import { useEffect, useRef } from "react";
import { useLiveMatchStore } from "../store/liveMatchStore";
import { useAuthStore } from "../store/authStore";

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
      const state = useLiveMatchStore.getState();
      const since = state.matchId === matchId ? state.lastSeq : 0;
      const reconnectingMatch = state.matchId === matchId && state.lastSeq > 0;
      if (state.matchId !== matchId) {
        useLiveMatchStore.setState({ matchId, scoreboard: null, recentDeliveries: [], lastSeq: 0 });
      }
      try {
        const response = await fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}?`);
        if (response.ok) {
          const snapshot = await response.json();
          if (snapshot?.scoreboard) {
            useLiveMatchStore.setState({ scoreboard: snapshot.scoreboard });
          }
          const watermark = snapshot?.match?.currentSeq;
          if (!reconnectingMatch && Number.isSafeInteger(watermark)) {
            useLiveMatchStore.setState({ lastSeq: watermark });
          }
          if (reconnectingMatch && Number.isSafeInteger(watermark) && watermark > since) {
            const replayResponse = await fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
            if (replayResponse.ok) {
              const replay = await replayResponse.json();
              for (const ball of replay.balls || []) {
                applyDelivery({
                  type: "ball",
                  seq: ball.seq,
                  matchId: ball.matchId,
                  innings: ball.innings,
                  matchCycle: ball.matchCycle,
                  over: ball.over,
                  ball: ball.ball,
                  batsman: ball.batsman,
                  bowler: ball.bowler,
                  runs: ball.runs,
                  extras: ball.extras,
                  extraType: ball.extraType,
                  wicket: ball.wicket,
                  dismissalType: ball.dismissalType,
                  isLegal: ball.isLegal,
                  scoreboard: useLiveMatchStore.getState().scoreboard
                });
              }
            }
          }
        }
      } catch {
        // Snapshot failure is recovered by replay over WebSocket.
      }
      try {
        const [statusResponse, leaderboardResponse, chatResponse] = await Promise.all([
          fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/predictions/status`),
          fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/leaderboard?limit=20`),
          fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/chat?limit=30`)
        ]);
        if (statusResponse.ok) {
          useLiveMatchStore.setState({ predictionWindow: await statusResponse.json() });
        }
        if (leaderboardResponse.ok) {
          const payload = await leaderboardResponse.json();
          useLiveMatchStore.setState({ leaderboard: payload.leaderboard || [] });
        }
        if (chatResponse.ok) {
          const payload = await chatResponse.json();
          useLiveMatchStore.setState({
            chatMessages: (payload.messages || []).slice(-200),
            chatNextCursor: payload.nextCursor
          });
        }
        const token = useAuthStore.getState().token;
        if (token) {
          const predictionResponse = await fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/predictions/me`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (predictionResponse.ok) {
            const payload = await predictionResponse.json();
            const window = useLiveMatchStore.getState().predictionWindow;
            const current = (payload.predictions || []).find((item) =>
              window && item.matchCycle === window.matchCycle &&
              item.innings === window.innings && item.over === window.targetOver
            ) || null;
            useLiveMatchStore.setState({ prediction: current });
          }
        }
      } catch {
        // Live state remains available through the WebSocket events.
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
          if (delivery.type === "prediction_window") {
            useLiveMatchStore.setState({ predictionWindow: delivery });
            return;
          }
          if (delivery.type === "leaderboard_update") {
            useLiveMatchStore.setState({ leaderboard: delivery.leaderboard || [] });
            return;
          }
          if (delivery.type === "prediction_settled") {
            const state = useLiveMatchStore.getState();
            const settlement = delivery.settlements?.find((item) =>
              state.prediction &&
              item.over === state.prediction.over
            );
            if (settlement) {
              useLiveMatchStore.setState({
                prediction: { ...state.prediction, status: "settled", ...settlement }
              });
            }
            return;
          }
          if (delivery.type === "chat_message") {
            useLiveMatchStore.getState().addChatMessage(delivery);
            return;
          }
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
