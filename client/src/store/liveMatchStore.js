import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

const MAX_CHAT_MESSAGES = 200;
const MAX_PREDICTIONS = 50;

function samePredictionSlot(a, b) {
  return a.matchCycle === b.matchCycle && a.innings === b.innings && a.over === b.over;
}

function mergeChat(current, incoming) {
  const byId = new Map(current.map((message) => [message.messageId, message]));
  for (const message of incoming) byId.set(message.messageId, message);
  return [...byId.values()].sort((a, b) => a.messageSeq - b.messageSeq).slice(-MAX_CHAT_MESSAGES);
}

export const useLiveMatchStore = create(
  persist(
    (set, get) => ({
      matchId: "demo",
      connectionState: "Offline",
      scoreboard: null,
      recentDeliveries: [],
      lastSeq: 0,
      lastEventSeq: 0,
      predictionWindow: null,
      // The signed-in fan's recent predictions (newest first, bounded).
      myPredictions: [],
      leaderboard: [],
      leaderboardCurrentUser: null,
      chatMessages: [],
      chatNextCursor: null,
      aiCommentaries: [],
      inningsSummaries: [],
      setConnectionState: (connectionState) => set({ connectionState }),
      advanceEventSeq: (eventSeq) => {
        if (Number.isSafeInteger(eventSeq)) set((state) => ({ lastEventSeq: Math.max(state.lastEventSeq, eventSeq) }));
      },
      setPredictionWindow: (predictionWindow) => set({ predictionWindow }),
      setMyPredictions: (predictions) => set({ myPredictions: predictions.slice(0, MAX_PREDICTIONS) }),
      upsertPrediction: (prediction) => {
        const rest = get().myPredictions.filter((item) => !samePredictionSlot(item, prediction));
        set({ myPredictions: [prediction, ...rest].slice(0, MAX_PREDICTIONS) });
      },
      // Applies only settlements for this fan's own prediction slot and bucket.
      applySettlements: (settlements = []) => {
        const updated = get().myPredictions.map((item) => {
          const match = settlements.find((settlement) => samePredictionSlot(item, settlement) && settlement.bucket === item.bucket);
          return match && item.status === "pending" ? { ...item, ...match, status: "settled" } : item;
        });
        set({ myPredictions: updated });
      },
      setLeaderboard: (leaderboard) => set({ leaderboard }),
      addChatMessage: (message) => {
        const state = get();
        if (state.chatMessages.some((item) => item.messageId === message.messageId)) return false;
        set({ chatMessages: mergeChat(state.chatMessages, [message]) });
        return true;
      },
      // Merges recovered history with what is shown, without duplicates, in seq order.
      mergeChatMessages: (messages) => set({ chatMessages: mergeChat(get().chatMessages, messages) }),
      mergeAiCommentaries: (commentaries) => {
        const byKey = new Map(get().aiCommentaries.map((item) => [`${item.matchId}:${item.matchCycle}:${item.innings}:${item.seq}`, item]));
        for (const item of commentaries) {
          if (item.commentary) byKey.set(`${item.matchId}:${item.matchCycle}:${item.innings}:${item.seq}`, item);
        }
        set({ aiCommentaries: [...byKey.values()].slice(-200) });
      },
      upsertInningsSummary: (summary) => {
        const key = `${summary.matchId}:${summary.matchCycle}:${summary.innings}`;
        const summaries = get().inningsSummaries.filter((item) => `${item.matchId}:${item.matchCycle}:${item.innings}` !== key);
        set({ inningsSummaries: [...summaries, summary].slice(-30) });
      },
      applyDelivery: (delivery) => {
        const state = get();
        if (!delivery || delivery.seq <= state.lastSeq) return false;
        const nextRecent = [delivery, ...state.recentDeliveries].slice(0, 12);
        set({
          // Replayed deliveries carry a partial scoreboard; keep fields they omit.
          scoreboard: delivery.scoreboard ? { ...state.scoreboard, ...delivery.scoreboard } : state.scoreboard,
          recentDeliveries: nextRecent,
          lastSeq: delivery.seq,
          lastEventSeq: Number.isSafeInteger(delivery.eventSeq)
            ? Math.max(state.lastEventSeq, delivery.eventSeq)
            : state.lastEventSeq
        });
        return true;
      },
      clearMatch: () => set({ scoreboard: null, recentDeliveries: [], lastSeq: 0, lastEventSeq: 0 })
    }),
    {
      name: "krikbuzz-live-match",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        matchId: state.matchId,
        scoreboard: state.scoreboard,
        recentDeliveries: state.recentDeliveries,
        lastSeq: state.lastSeq,
        lastEventSeq: state.lastEventSeq,
        predictionWindow: state.predictionWindow,
        myPredictions: state.myPredictions,
        leaderboard: state.leaderboard,
        chatMessages: state.chatMessages,
        aiCommentaries: state.aiCommentaries,
        inningsSummaries: state.inningsSummaries
      })
    }
  )
);
