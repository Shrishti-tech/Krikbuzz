import { motion } from "framer-motion";
import { ArrowDownRight, Sparkles } from "lucide-react";

export default function StadiumPanel({ compact = false }) {
  return (
    <section className={`stadium-panel ${compact ? "stadium-panel-compact" : ""}`}>
      <div className="stadium-art" aria-hidden="true">
        <div className="stadium-lights stadium-lights-left" />
        <div className="stadium-lights stadium-lights-right" />
        <div className="stadium-bowl" />
        <div className="stadium-crowd" />
        <div className="stadium-pitch"><i /><i /><i /></div>
        <div className="stadium-boundary" />
      </div>
      <div className="stadium-panel-content">
        <motion.span className="eyebrow eyebrow-light" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <Sparkles size={14} /> MADE FOR THE MOMENTS
        </motion.span>
        <h2>Cricket is more<br />than a <em>score.</em></h2>
        <p>It’s the hush before the ball. The roar after it. Find your place in every moment.</p>
        {!compact && <div className="panel-note"><ArrowDownRight size={17} /> YOUR GAME. YOUR PEOPLE. YOUR ARENA.</div>}
      </div>
      <div className="stadium-swipe" />
    </section>
  );
}
