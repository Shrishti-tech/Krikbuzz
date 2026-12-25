import { useEffect, useRef } from "react";
import { useLiveMatchStore } from "../store/liveMatchStore";
import { useAuthStore } from "../store/authStore";
import { API_URL, toWebSocketUrl } from "../services/endpoints";

function getWebSocketUrl(matchId) {
  return toWebSocketUrl(API_URL, matchId);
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
      const apiUrl = API_URL;
      const state = useLiveMatchStore.getState();
      let since = state.matchId === matchId ? state.lastSeq : 0;
      let sinceEvent = state.matchId === matchId ? state.lastEventSeq : 0;
      const reconnectingMatch = state.matchId === matchId && state.lastSeq > 0;
      if (state.matchId !== matchId) {
        useLiveMatchStore.setState({ matchId, scoreboard: null, recentDeliveries: [], lastSeq: 0, lastEventSeq: 0 });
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
            // A first visit starts from the snapshot's position. Connecting with the stale zero
            // cursors replays the whole event journal, and live events wait until it finishes.
            const eventWatermark = Number.isSafeInteger(snapshot.match.eventSeq) ? snapshot.match.eventSeq : 0;
            since = watermark;
            sinceEvent = eventWatermark;
            useLiveMatchStore.setState({ lastSeq: watermark, lastEventSeq: eventWatermark });
          }
          if (reconnectingMatch && Number.isSafeInteger(watermark) && watermark > since) {
            const replayResponse = await fetch(`${apiUrl}/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
            if (replayResponse.ok) {
              const replay = await replayResponse.json();
              for (const ball of replay.balls || []) {
                applyDelivery({
                  type: "ball",
                  seq: ball.seq,
                  eventSeq: ball.eventSeq,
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
                  commentary: ball.commentary,
                  commentaryStatus: ball.commentaryStatus,
                  scoreboard: useLiveMatchStore.getState().scoreboard
                });
              }
            }
          }
        }
      } catch {
        // Snapshot failure is recovered by replay over WebSocket.
      }
      await recoverPhase4State();
      connect(since, sinceEvent);
    }

    // Re-reads prediction, leaderboard and chat state over REST. Runs before each
    // (re)connect and again once the socket is open, closing the gap between the two.
    async function recoverPhase4State(afterSeq = 0) {
      const apiUrl = API_URL;
      const base = `${apiUrl}/matches/${encodeURIComponent(matchId)}`;
      const token = useAuthStore.getState().token;
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      try {
        const [statusResponse, leaderboardResponse, chatResponse, mineResponse, commentaryResponse, summariesResponse] = await Promise.all([
          fetch(`${base}/predictions/status`),
          fetch(`${base}/leaderboard?limit=100`, { headers }),
          fetch(`${base}/chat?limit=30`),
          token ? fetch(`${base}/predictions/me`, { headers }) : Promise.resolve(null),
          fetch(`${base}/commentary?limit=100&filter=all&since=${encodeURIComponent(afterSeq)}`),
          fetch(`${base}/summaries`)
        ]);
        const store = useLiveMatchStore.getState();
        if (statusResponse.ok) useLiveMatchStore.setState({ predictionWindow: await statusResponse.json() });
        if (leaderboardResponse.ok) {
          const payload = await leaderboardResponse.json();
          useLiveMatchStore.setState({ leaderboard: payload.leaderboard || [], leaderboardCurrentUser: payload.currentUser || null });
        }
        if (chatResponse.ok) {
          const payload = await chatResponse.json();
          store.mergeChatMessages(payload.messages || []);
          if (!useLiveMatchStore.getState().chatNextCursor) useLiveMatchStore.setState({ chatNextCursor: payload.nextCursor });
        }
        if (mineResponse?.ok) store.setMyPredictions((await mineResponse.json()).predictions || []);
        if (commentaryResponse.ok) {
          let payload = await commentaryResponse.json();
          let pageCount = 0;
          while (true) {
            store.mergeAiCommentaries((payload.deliveries || []).filter((ball) => ball.commentary));
            const oldest = payload.deliveries?.[payload.deliveries.length - 1]?.seq;
            if (!afterSeq || !payload.nextCursor || (oldest !== undefined && oldest <= afterSeq) || pageCount >= 19) break;
            const next = await fetch(`${base}/commentary?limit=100&filter=all&cursor=${encodeURIComponent(payload.nextCursor)}`);
            if (!next.ok) break;
            payload = await next.json();
            pageCount += 1;
          }
        }
        if (summariesResponse.ok) {
          const payload = await summariesResponse.json();
          for (const summary of payload.summaries || []) store.upsertInningsSummary(summary);
        }
      } catch {
        // Live state remains available through the WebSocket events.
      }
    }

    function connect(since, sinceEvent) {
      if (unmountedRef.current) return;
      setConnectionState(attemptRef.current === 0 ? "Connecting" : "Reconnecting");
      const url = getWebSocketUrl(matchId);
      url.searchParams.set("since", String(since));
      url.searchParams.set("sinceEvent", String(sinceEvent));
      const socket = new WebSocket(url.toString());
      socketRef.current = socket;

      socket.onopen = () => {
        attemptRef.current = 0;
        setConnectionState("Live");
        if (since > 0) recoverPhase4State(since);
      };
      socket.onmessage = (event) => {
        try {
          const delivery = JSON.parse(event.data);
          const recordEventCursor = () => useLiveMatchStore.getState().advanceEventSeq(delivery.eventSeq);
          if (delivery.type === "prediction_window") {
            useLiveMatchStore.setState({ predictionWindow: delivery });
            recordEventCursor();
            return;
          }
          if (delivery.type === "leaderboard_update") {
            const leaderboard = delivery.leaderboard || [];
            const userId = useAuthStore.getState().user?.id;
            const mine = leaderboard.find((row) => row.userId === userId);
            useLiveMatchStore.setState((state) => ({
              leaderboard,
              leaderboardCurrentUser: mine || state.leaderboardCurrentUser
            }));
            recordEventCursor();
            return;
          }
          if (delivery.type === "prediction_settled") {
            useLiveMatchStore.getState().applySettlements(delivery.settlements);
            recordEventCursor();
            return;
          }
          if (delivery.type === "chat_message") {
            useLiveMatchStore.getState().addChatMessage(delivery);
            recordEventCursor();
            return;
          }
          if (delivery.type === "commentary_update") {
            useLiveMatchStore.getState().mergeAiCommentaries([delivery]);
            recordEventCursor();
            return;
          }
          if (delivery.type === "innings_summary") {
            useLiveMatchStore.getState().upsertInningsSummary(delivery);
            recordEventCursor();
            return;
          }
          if (delivery.type !== "ball") {
            recordEventCursor();
            return;
          }
          const state = useLiveMatchStore.getState();
          const expected = state.lastSeq + 1;
          if (delivery.seq > expected) {
            setConnectionState("Catching up");
            socket.close();
            return;
          }
          if (!applyDelivery(delivery)) recordEventCursor();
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
