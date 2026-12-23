import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { api } from "../services/api";
import { useLiveMatchStore } from "../store/liveMatchStore";
import { useToast } from "./Toast";

export default function FanChatPanel({ matchId = "demo", connectionState, disabled = false }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [moderationMode, setModerationMode] = useState("deterministic");
  const messages = useLiveMatchStore((state) => state.chatMessages);
  const nextCursor = useLiveMatchStore((state) => state.chatNextCursor);
  const listRef = useRef(null);
  // One ID per composed message, reused on retry so the server stores it only once.
  const clientMessageIdRef = useRef(null);
  const toast = useToast();

  useEffect(() => {
    if (!listRef.current) return;
    const list = listRef.current;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    if (nearBottom) list.scrollTop = list.scrollHeight;
  }, [messages]);

  useEffect(() => {
    let active = true;
    api.get(`/matches/${encodeURIComponent(matchId)}/chat/status`).then((response) => {
      if (active) setModerationMode(response.data.mode);
    }).catch(() => {
      if (active) setModerationMode("deterministic");
    });
    return () => { active = false; };
  }, [matchId]);

  async function loadOlder() {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const response = await api.get(`/matches/${encodeURIComponent(matchId)}/chat`, {
        params: { limit: 30, before: nextCursor }
      });
      useLiveMatchStore.getState().mergeChatMessages(response.data.messages || []);
      useLiveMatchStore.setState({ chatNextCursor: response.data.nextCursor });
    } catch {
      setError("Older messages could not be loaded.");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function sendMessage(event) {
    event?.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      if (!clientMessageIdRef.current) {
        // randomUUID needs a secure context (HTTPS or localhost); fall back elsewhere.
        clientMessageIdRef.current = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      }
      const response = await api.post(`/matches/${encodeURIComponent(matchId)}/chat`, { text, clientMessageId: clientMessageIdRef.current });
      useLiveMatchStore.getState().addChatMessage(response.data.message);
      clientMessageIdRef.current = null;
      setText("");
    } catch (requestError) {
      const message = requestError.response?.data?.message || "Message could not be sent.";
      setError(message);
      if (requestError.response?.status === 429) toast("Chat rate limit reached. Please wait.", "error");
      if (requestError.response?.status === 422) toast("Message rejected by community moderation.", "error");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }

  return (
    <section className="phase4-card fan-chat-panel" aria-labelledby="fan-chat-heading">
      <div className="phase4-card-heading">
        <div><span className="eyebrow"><span className="eyebrow-line" /> REAL-TIME</span><h2 id="fan-chat-heading">Fan Arena</h2></div>
        <span className={connectionState === "Live" ? "chat-live" : "chat-offline"}>{connectionState}</span>
      </div>
      {nextCursor && <button type="button" className="load-chat" onClick={loadOlder} disabled={disabled || loadingOlder}>{loadingOlder ? "Loading…" : "Load older messages"}</button>}
      {disabled && <p className="phase4-error" role="status">Chat is unavailable while offline.</p>}
      <div className="chat-messages" ref={listRef} role="log" aria-live="polite">
        {messages.length === 0 ? <p className="phase4-empty">Be the first fan to start the conversation.</p> : messages.map((message) => (
          <article className="chat-message" key={message.messageId}>
            <span className="chat-avatar">{message.displayName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span>
            <div><div className="chat-meta"><strong>{message.displayName}</strong><time>{message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</time></div><p>{message.text}</p></div>
          </article>
        ))}
      </div>
      <form className="chat-compose" onSubmit={sendMessage}>
        <label htmlFor="fan-chat-text">Chat message</label>
        <textarea id="fan-chat-text" value={text} maxLength={500} rows={2} disabled={disabled} onChange={(event) => { clientMessageIdRef.current = null; setText(event.target.value); }} onKeyDown={handleKeyDown} placeholder="Talk about the match…" />
        <div className="chat-compose-footer"><span>{text.length}/500</span><button className="button button-green button-small" type="submit" disabled={disabled || !text.trim() || sending}><Send size={14} /> {sending ? "Sending…" : "Send"}</button></div>
      </form>
      {error && <p className="phase4-error" role="alert">{error}</p>}
      <p className="chat-guidelines">Keep it respectful. Messages are checked by {moderationMode === "groq" ? "AI-assisted moderation and safety filters" : "deterministic community safety filters"}. Posts are paused if active AI moderation is unavailable.</p>
    </section>
  );
}
