import { ArrowUpRight } from "lucide-react";

export default function FeatureCard({ icon: Icon, number, title, description, comingSoon = false }) {
  return (
    <article className={`feature-card ${comingSoon ? "feature-card-soon" : ""}`}>
      <div className="feature-top">
        <span className="feature-icon"><Icon size={20} strokeWidth={1.8} /></span>
        <span className="feature-number">{number}</span>
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {comingSoon && <span className="coming-label">COMING SOON</span>}
      {!comingSoon && <ArrowUpRight className="feature-arrow" size={17} />}
    </article>
  );
}
