import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

export const useLiveMatchStore = create(
  persist(
    (set, get) => ({
      matchId: "demo",
      connectionState: "Offline",
      scoreboard: null,
      recentDeliveries: [],
      lastSeq: 0,
      predictionWindow: null,
      prediction: null,
      leaderboard: [],
      chatMessages: [],
      chatNextCursor: null,
      setConnectionState: (connectionState) => set({ connectionState }),
      setPredictionWindow: (predictionWindow) => set({ predictionWindow }),
      setPrediction: (prediction) => set({ prediction }),
      setLeaderboard: (leaderboard) => set({ leaderboard }),
      addChatMessage: (message) => {
        const state = get();
        if (state.chatMessages.some((item) => item.messageId === message.messageId)) return false;
        set({ chatMessages: [...state.chatMessages, message].slice(-200) });
        return true;
      },
      applyDelivery: (delivery) => {
        const state = get();
        if (!delivery || delivery.seq <= state.lastSeq) return false;
        const nextRecent = [delivery, ...state.recentDeliveries].slice(0, 12);
        set({
          // Replayed deliveries carry a partial scoreboard; keep fields they omit.
          scoreboard: delivery.scoreboard ? { ...state.scoreboard, ...delivery.scoreboard } : state.scoreboard,
          recentDeliveries: nextRecent,
          lastSeq: delivery.seq
        });
        return true;
      },
      clearMatch: () => set({ scoreboard: null, recentDeliveries: [], lastSeq: 0 })
    }),
    {
      name: "krikbuzz-live-match",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        matchId: state.matchId,
        scoreboard: state.scoreboard,
        recentDeliveries: state.recentDeliveries,
        lastSeq: state.lastSeq,
        predictionWindow: state.predictionWindow,
        prediction: state.prediction,
        leaderboard: state.leaderboard,
        chatMessages: state.chatMessages
      })
    }
  )
);
