import { useLayoutEffect, useRef, useMemo, useState } from 'react';
import type { Area } from '@kit';
import { fmtH } from '../api/adapter';

type Layer = 'total' | 'fix' | 'gap';
const layers: [Layer,string][] = [['total','All rework'],['fix','Fixes'],['gap','Est. feature gap']];
function hours(a: Area, mode: Layer) {
  return mode === 'gap' ? a.byKind.feature : mode === 'fix' ? a.lostHours-a.byKind.feature : a.lostHours;
}
type Station = {x:number; y:number; area:Area; h:number};
// Coordinates are schematic. Keep each area's position stable while the measure changes.
const layout = [[.15,.16],[.432,.184],[.742,.132],[.197,.49],[.51,.49],[.839,.43],[.15,.813],[.444,.842],[.786,.79]];
function arrange(areas: Area[], layer: Layer): Station[] {
  return areas.map((area,i) => {
    const cols = Math.ceil(Math.sqrt(areas.length));
    const rows = Math.ceil(areas.length / cols);
    const row = Math.floor(i/cols);
    const count = Math.min(cols, areas.length - row * cols);
    const [x,y] = areas.length === 9 ? layout[i]! : [((i % cols)+.5)/count, (row+.5)/rows];
    return {area, x:x!, y:y!, h:Math.max(0,hours(area,layer))};
  });
}

const palette = ['#092337','#0b3044','#0e3c50','#0f475a','#105466','#125f6c','#126b74','#117881','#11868e','#0d9397','#159fa0','#0c8c94','#087781','#076273','#0e4c65','#0e3a54','#0c2b43','#0a1e34','#09192b'];

// A continuous surface between discrete observations. Contours interpolate the square-root
// scale, so even the smallest share of a very large portfolio is visible. Only the stations
// have data; the area between them is for locating peaks, never used in calculations.
function draw(canvas: HTMLCanvasElement, points: Station[], max: number) {
  const rect = canvas.getBoundingClientRect();
  const w = canvas.width = Math.max(1, Math.min(1920, Math.round(rect.width * 1.6)));
  const h = canvas.height = Math.max(1, Math.min(1550, Math.round(rect.height * 1.6)));
  const ctx=canvas.getContext('2d');
  if(!ctx) return;
  const image = ctx.createImageData(w,h);
  const colors = palette.map(s=>[1,3,5].map(i=>parseInt(s.substring(i,i+2),16)));
  const strength=points.map(p=>Math.sqrt(p.h / max));
  const values = new Float32Array(w*h);
  const xs=new Float32Array(w);
  for(let i=0;i<w;i++)xs[i]=Math.sin(i/w*16)*.037+Math.sin(i/w*35)*.016+Math.sin(i/w*73)*.005+Math.cos(i/w*162)*.0018;
  const spread=Math.max(1,points.length/7);
  for(let j=0;j<h;j++) {
    const v=j/h, warp=Math.sin(v*15)*.032+Math.cos(v*39)*.009+Math.sin(v*85)*.003+Math.cos(v*155)*.002;
    for(let i=0;i<w;i++){
      const u=i/w;
      let d=0;
      for(let k=0;k<points.length;k++) {
        const p=points[k]!;
        const dx=u-p.x,dy=v-p.y;
        const t=Math.min(1, (dx*dx+dy*dy)*64);
        const x=dx+t*warp,y=dy+t*xs[i]!;
        const r=(x*x*11+y*y*10+x*y*6)*spread;
        const s=strength[k]!/(1+r+r*r*.76);
        d+=s*s*s*s;
      }
      values[i+j*w] = Math.min(18,Math.sqrt(Math.sqrt(d))*18);
    }
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=i+j*w, d=values[k]!, band=Math.floor(d);
    const edge=Math.abs(d-Math.round(d));
    const dx=d-values[i?k-1:k]!, dy=d-values[j?k-w:k]!;
    const slope=Math.sqrt(dx*dx+dy*dy);
    const line = d>0 ? Math.min(1,Math.max(0,1.3-edge/Math.max(slope,.0001))) : 0;
    const tint = line * (Math.round(d)%3===0 ? .64 : .32);
    // Shade the side of each ledge facing away from the light.
    const rise=dx+dy;
    const shade=1-Math.max(-1,Math.min(1,rise*34))*.25*(1-(d-band))**3;
    const c=colors[band]!;
    image.data[k*4]=c[0]!*shade*(1-tint)+113*tint;
    image.data[k*4+1]=c[1]!*shade*(1-tint)+244*tint;
    image.data[k*4+2]=c[2]!*shade*(1-tint)+232*tint;
    image.data[k*4+3]=255;
  }
  ctx.putImageData(image,0,0);
}

export function Bathymetry({areas,selected,onPick,tour=false}: {areas:Area[]; selected:string; tour?:boolean; onPick:(id:string)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [layer,setLayer]=useState<Layer>('total');

  const group=9;
  const page=Math.max(0,Math.floor(areas.findIndex(a=>a.id===selected)/group));
  const points=useMemo(()=>arrange(areas.slice(page*group,(page+1)*group),layer),[areas,page,layer]);
  const peak=Math.max(0,...areas.map(a=>hours(a,layer)));
  const max=peak||1;
  // Paint before exposing the station labels. A second result from the comparison
  // period may replace every Area object without changing the visible surface.
  const surface = JSON.stringify([max, points.map(({x,y,h})=>[x,y,h])]);
  const lastPaint = useRef('');
  useLayoutEffect(()=>{
    const el=canvas.current;
    if (!el) return;
    const paint=()=>{
      const key=surface+':'+el.clientWidth+'x'+el.clientHeight;
      if(key===lastPaint.current || !el.clientWidth || !el.clientHeight) return;
      draw(el,points,max);
      lastPaint.current=key;
    };
    paint();
    const ro=new ResizeObserver(paint);
    ro.observe(el);
    return ()=>ro.disconnect();
  },[points,max,surface]);
  return <>
    {!tour && <div className="ut-depth-head">

      <div role="group" aria-label="Measure">{layers.map(([key,label])=><button key={key} aria-pressed={layer===key} onClick={()=>setLayer(key)}>{label}</button>)}</div>
    </div>}
    <div className="ut-depth-map" role="group" aria-label="Select a product area">
      <canvas ref={canvas} aria-hidden/>
      {points.map(({area:a,x,y,h})=>
        <button key={a.id} type="button" className="ut-station" data-low={y>.7 || undefined} title={a.name+', '+fmtH(h)+' h'} aria-label={a.name+' '+fmtH(h)+' hours'} aria-pressed={selected===a.id}
          style={{left:x*100+'%',top:y*100+'%'}} onClick={()=>onPick(a.id)}>
          <i aria-hidden/><span>{a.name}</span>
          <strong>{fmtH(h)}<small> h</small></strong>
        </button>)}
    </div>
    {areas.length>group && <div className="ut-depth-key">
        <button disabled={!page} onClick={()=>onPick(areas[(page-1)*group]!.id)}>Previous</button> {page+1}/{Math.ceil(areas.length/group)} <button disabled={(page+1)*group>=areas.length} onClick={()=>onPick(areas[(page+1)*group]!.id)}>Next</button>
    </div>}
  </>;
}
