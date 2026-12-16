import { useEffect, useRef, useMemo, useState } from 'react';
import type { Area } from '@kit';
import { fmtH } from '../api/adapter';

type Layer = 'total' | 'fix' | 'gap';
const layers: [Layer,string][] = [['total','Total'],['fix','Fixes'],['gap','Feature gap']];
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

const palette = ['#0d3345','#10445a','#135568','#116377','#117684','#10868d','#139698','#0c838d','#0d7883','#0c6879','#105974','#104c6a','#124262','#123756','#112e4c','#102743','#0c223a','#0a1b31','#09182b'];

// A continuous surface between discrete observations. Contours interpolate the square-root
// scale, so even the smallest share of a very large portfolio is visible. Only the stations
// have data; the area between them is for locating peaks, never used in calculations.
function draw(canvas: HTMLCanvasElement, points: Station[], max: number) {
  const rect = canvas.getBoundingClientRect();
  const w = canvas.width = Math.max(1, Math.min(1500, Math.round(rect.width * 1.6)));
  const h = canvas.height = Math.max(1, Math.min(980, Math.round(rect.height * 1.6)));
  const ctx=canvas.getContext('2d');
  if(!ctx) return;
  const image = ctx.createImageData(w,h);
  const colors = palette.map(s=>[1,3,5].map(i=>parseInt(s.substring(i,i+2),16)));
  const strength=points.map(p=>Math.sqrt(p.h / max));
  const values = new Float32Array(w*h);
  const xs=new Float32Array(w);
  for(let i=0;i<w;i++)xs[i]=Math.sin(i/w*16)*.031+Math.sin(i/w*35)*.012+Math.sin(i/w*67)*.004;
  const spread=Math.max(1,points.length/7);
  for(let j=0;j<h;j++) {
    const v=j/h, warp=Math.sin(v*15)*.026+Math.cos(v*39)*.007+Math.sin(v*85)*.003;
    for(let i=0;i<w;i++){
      const u=i/w;
      let d=0;
      for(let k=0;k<points.length;k++) {
        const p=points[k]!;
        const dx=u-p.x,dy=v-p.y;
        const t=Math.min(1, (dx*dx+dy*dy)*64);
        const x=dx+t*warp,y=dy+t*xs[i]!;
        const r=(x*x*18+y*y*13+x*y*3.8)*spread;
        const s=strength[k]!/(1+r+r*r*.76);
        d+=s*s*s*s;
      }
      values[i+j*w] = Math.min(18,Math.sqrt(Math.sqrt(d))*18);
    }
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=i+j*w, d=values[k]!, band=Math.floor(d);
    const edge=Math.abs(d-Math.round(d));
    const slope=Math.hypot(d-values[Math.max(0,k-1)]!,d-values[Math.max(0,k-w)]!);
    const line = d>0 ? Math.min(1,Math.max(0,1.2-edge/Math.max(slope,.0001))) : 0;
    const tint = line * (Math.round(d)%3===0 ? .62 : .29);
    const c=colors[band]!;
    image.data[k*4]=c[0]!*(1-tint)+113*tint;
    image.data[k*4+1]=c[1]!*(1-tint)+244*tint;
    image.data[k*4+2]=c[2]!*(1-tint)+232*tint;
    image.data[k*4+3]=255;
  }
  ctx.putImageData(image,0,0);
}

export function Bathymetry({areas,selected,onPick,tour=false}: {areas:Area[]; selected:string; tour?:boolean; onPick:(id:string)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [layer,setLayer]=useState<Layer>('total');
  const [offset,setOffset]=useState(0);
  const group=9;
  const page=Math.min(offset,Math.max(0,Math.ceil(areas.length/group)-1));
  const points=useMemo(()=>arrange(areas.slice(page*group,(page+1)*group),layer),[areas,page,layer]);
  const peak=Math.max(0,...areas.map(a=>hours(a,layer)));
  const max=peak||1;
  useEffect(()=>{
    const el=canvas.current;
    if (!el) return;
    let t=0;
    const ro=new ResizeObserver(()=>{
      cancelAnimationFrame(t);
      t=requestAnimationFrame(()=>draw(el,points,max));
    });
    ro.observe(el);
    return ()=>{ro.disconnect();cancelAnimationFrame(t);};
  },[points,max]);
  useEffect(()=>setOffset(Math.max(0,Math.floor(areas.findIndex(a=>a.id===selected)/group))),[areas,selected]);
  return <>
    {!tour && <div className="ut-depth-head">
      <h1 id="ut-map-statement" className="ut-title">Rework map</h1>
      <div role="group" aria-label="Measure">{layers.map(([key,label])=><button key={key} aria-pressed={layer===key} onClick={()=>setLayer(key)}>{label}</button>)}</div>
    </div>}
    <div className="ut-depth-map" role="group" aria-label="Select a product area">
      <canvas ref={canvas} aria-hidden/>
      {points.map(({area:a,x,y,h})=>
        <button key={a.id} type="button" className="ut-station" title={a.name+' · '+fmtH(h)+' h'} aria-label={a.name+' '+fmtH(h)+' hours'} aria-pressed={selected===a.id}
          style={{left:x*100+'%',top:y*100+'%'}} onClick={()=>onPick(a.id)}>
          <span>{a.name}</span>
          <strong>{fmtH(h)}<small> h</small></strong>
        </button>)}
    </div>
    <div className="ut-depth-key">
      <span>{layer==='gap'?'Estimated hours above the feature median':layer==='fix'?'Bugs, incidents and reopened work':'Fixes plus the estimated feature gap'}</span>
      {areas.length>group ? <div>
        <button disabled={!page} onClick={()=>onPick(areas[(page-1)*group]!.id)}>Previous</button> {page+1}/{Math.ceil(areas.length/group)} <button disabled={(page+1)*group>=areas.length} onClick={()=>onPick(areas[(page+1)*group]!.id)}>Next</button>
      </div> : !peak ? <span>No hours</span> : <span className="ut-depth-scale">0 <i style={{background:'linear-gradient(90deg,'+palette.join(',')+')'}}/> {fmtH(max)} h</span>}
    </div>
  </>;
}
