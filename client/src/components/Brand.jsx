import { Activity } from "lucide-react";
import { Link } from "react-router-dom";

export default function Brand({ compact = false }) {
  return (
    <Link to="/" className="brand-lockup" aria-label="Krikbuzz Live home">
      <span className="brand-mark" aria-hidden="true">
        <Activity size={21} strokeWidth={2.6} />
        <span className="brand-seam" />
      </span>
      {!compact && (
        <span className="brand-wordmark">
          <strong>KRIKBUZZ<span>LIVE</span></strong>
          <small>EVERY BALL. EVERY EMOTION.</small>
        </span>
      )}
    </Link>
  );
}
