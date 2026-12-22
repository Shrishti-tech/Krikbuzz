import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine
} from "recharts";

export default function AnalyticsView({ data }) {
  if (!data) return <div className="mc-empty">No analytics have been recorded.</div>;
  const breakdown = [
    ["Dots", data.breakdown.dot], ["Singles", data.breakdown.single], ["Doubles", data.breakdown.double],
    ["Triples", data.breakdown.triple], ["Fours", data.breakdown.four], ["Sixes", data.breakdown.six], ["Extras", data.breakdown.extras]
  ].map(([name, value]) => ({ name, value }));
  return (
    <div className="analytics-grid">
      <section className="mc-card chart-card"><h2>Runs progression</h2><ResponsiveContainer width="100%" height={240}>
        <LineChart data={data.progression}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="ball" label={{ value: "Legal ball", position: "insideBottom", offset: -4 }} /><YAxis /><Tooltip /><ReferenceLine y={0} /><Line type="monotone" dataKey="runs" stroke="#22c55e" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer></section>
      <section className="mc-card chart-card"><h2>Runs per over</h2><ResponsiveContainer width="100%" height={240}>
        <BarChart data={data.runsPerOver}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="over" /><YAxis /><Tooltip /><Bar dataKey="runs" fill="#22c55e" />
        </BarChart>
      </ResponsiveContainer></section>
      <section className="mc-card chart-card"><h2>Scoring breakdown (deliveries)</h2><ResponsiveContainer width="100%" height={240}>
        <BarChart data={breakdown}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="value" fill="#3b82f6" />
        </BarChart>
      </ResponsiveContainer></section>
      <section className="mc-card match-stat-grid">
        <h2>Match statistics</h2>
        <div><span>Boundaries<strong>{data.stats.boundaries}</strong></span><span>Extras<strong>{data.stats.extras}</strong></span><span>Dot-ball percentage<strong>{data.stats.dotBallPercentage}%</strong></span><span>Highest partnership<strong>{data.stats.highestPartnership}</strong></span><span>Best scoring over<strong>{data.stats.bestScoringOver}</strong></span><span>Legal deliveries<strong>{data.stats.totalLegalDeliveries}</strong></span></div>
      </section>
    </div>
  );
}
