// Hours back against hours it cost, on one scale: the fill is what the lower leak has returned, the tick is the cost.
import { hours } from '../../../src/issue';

export function Gauge({ back, cost }: { back: number; cost: number }) {
  const scale = Math.max(cost, back, 1) * 1.08;
  const fill = Math.max(0, back);
  return (
    <div className="ut-macro__gauge" role="img" aria-label={`${hours(fill)} hours back against ${hours(cost)} hours of cost`}>
      <span className="ut-macro__gaugefill" style={{ width: `${(fill / scale) * 100}%` }}>{fill>0 && <i aria-hidden/>}</span>
      <span className="ut-macro__gaugecost" style={{ left: `${(cost / scale) * 100}%` }}>
        <span className="ut-fig-s" style={cost/scale<.4 ? {left:0,right:'auto'}:undefined}>Cost {hours(cost)} h</span>
      </span>
    </div>
  );
}
