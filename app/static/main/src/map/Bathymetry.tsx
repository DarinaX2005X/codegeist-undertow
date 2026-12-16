import type { CSSProperties } from 'react';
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
const layout = [[.1,.13],[.428,.094],[.826,.132],[.132,.505],[.51,.5],[.872,.455],[.13,.894],[.459,.907],[.864,.878]];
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

// The pins live in the water plane. A sounding goes down to the corresponding
// fitted depth. A perspective projection keeps the pins in exactly the same
// place when switching measures, even though the floor underneath them moves.
function project(x: number, y: number) {
  return { left: .50 + (x - .50) * (.805 + .16 * y) - .027 * (y - .5),
           water: .147 + .555 * y + .084 * (x - .5) };
}
const drop = .134;
const bands = ['#174b61','#175469','#165e72','#176b7c','#177786','#1b8791','#1a969e',
  '#1baab0','#22bdbe','#1db0b8','#0d95a3','#087c93','#086481','#084e6b',
  '#093e5e','#093250','#092947','#08213e','#071c35','#07182f','#05162a'];

// A software-rendered relief. Only the surveyed locations have measurements.
// Compact weights fall to zero smoothly and are exact at each pin. Square-root
// spacing keeps small areas visible. Never use the interpolated field as data.
function draw(canvas: HTMLCanvasElement, points: Station[], max: number) {
  const rect = canvas.getBoundingClientRect();
  const w = canvas.width = Math.max(2, Math.min(1900, Math.round(rect.width * 1.8)));
  const h = canvas.height = Math.max(2, Math.min(1500, Math.round(rect.height * 1.8)));
  const ctx=canvas.getContext('2d');
  if(!ctx) return;
  const image = ctx.createImageData(w,h);
  const rgb = bands.map(s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)));
  const strength=points.map(p=>Math.sqrt(p.h/max));
  const n=Math.max(270,Math.min(720,Math.round(h*.75)));
  const stride=w+1;
  const values=new Float32Array(stride*(n+1));

  const shift=new Float32Array(stride);
  for(let i=0;i<=w;i++){
    const u=i/w;
    shift[i]=Math.sin(13*u)*.029+Math.cos(32*u)*.008+Math.sin(66*u)*.0028+Math.cos(142*u)*.0012;
  }
  const spread=Math.max(1,points.length/7);
  for(let j=0;j<=n;j++) {
    const v=j/n, warp=Math.cos(v*14)*.035+Math.sin(v*33)*.011+Math.sin(v*81)*.0025+Math.cos(v*185)*.0008;
    for(let i=0;i<=w;i++){
      const u=i/w;
      let d=0, weight=0;
      for(let k=0;k<points.length;k++) {
        const p=points[k]!;
        const dx=u-p.x, dy=v-p.y;
        const t=Math.min(1,(dx*dx+dy*dy)*82);
        const x=dx+t*warp, y=dy+t*shift[i]!;
        const r=(x*x*9+y*y*8+x*y*4)*spread;
        const f=1/(.0000001+r*r);
        weight+=f;
        d+=f*strength[k]!/(1+r*1.03);
      }
      values[i+stride*j]=d/(weight+1.6);
    }
  }
  // Project each column from rear to front. A nearer face occludes the farther
  // one. The bottom and side faces carry the same 20 depth intervals.
  for(let i=0;i<w;i++){
    const x=i/w;
    let prevY=-1, prevD=0;
    for(let j=0;j<=n;j++){
      const v=j/n, u=.5+(x-.50+.027*(v-.5))/(.805+.16*v);
      if(u<0||u>=1) continue;
      const col=Math.floor(u*w);
      const k=j*stride+col;
      const d=values[k]!;
      const y=Math.floor(h*(project(u,v).water+drop*d));
      const right=Math.min(w-col,Math.round(w*.016)), left=Math.min(col,Math.round(w*.016));
      const frontStep=Math.min(n-j,Math.round(n*.018)), backStep=Math.min(j,Math.round(n*.018));
      const dx=(values[k+right]!-values[k-left]!)*w/(left+right);
      const dy=(values[k+stride*frontStep]!-values[k-stride*backStep]!)*n/(frontStep+backStep);
      const normal=Math.sqrt(1+.092*(dx*dx+dy*dy));
      const light=Math.max(.35,Math.min(1.65,(1+.145*dx+.166*dy)/normal));
      const yieldPerPixel=Math.max(.0001,Math.sqrt(dx*dx/(w*w)+dy*dy/(n*n))*20);
      if(prevY<0) { prevY=y-1; prevD=d; }
      for(let row=prevY+1;row<=y;row++){
        const z=20*(prevD+(d-prevD)*(row-prevY)/(y-prevY));
        const near=Math.round(z);
        const edge=Math.abs(z-near)/yieldPerPixel;
        const line=Math.min(1,Math.max(0,1.55-edge));
        const tint=row===y && (j===0||u<.001||u>.999) ? .86 : line*(near%4===0?.76:.50);
        const c=rgb[Math.floor(z)]!;
        const shade=light*(.86+.18*(z%1))*(1-tint);
        const id=(i+w*row)*4;
        image.data[id]=c[0]!*shade+127*tint;
        image.data[id+1]=c[1]!*shade+248*tint;
        image.data[id+2]=c[2]!*shade+235*tint;
        image.data[id+3]=255;
      }
      prevY=y; prevD=d;
    }
    if(prevY<0) continue;
    const front=project(.5+(x-.50+.0135)/.965,1).water;
    for(let row=prevY+1;row<h*(front+.19);row++){
      const z=(row/h-front)/.19;
      const t=Math.max(0,1-z);
      const line=Math.abs(z*20-Math.round(z*20))<.072;
      const id=(i+w*row)*4;
      image.data[id]=6+6*t;
      image.data[id+1]=32+32*t+(line?14:0);
      image.data[id+2]=50+35*t+(line?15:0);
      image.data[id+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  // The back and side rails are the water plane. Short marks continue to
  // the front edge so the change in perspective is visible even at zero.
  const line=(x:number,y:number,move=false)=>{
    const p=project(x,y);
    if(move)ctx.moveTo(p.left*w,p.water*h);else ctx.lineTo(p.left*w,p.water*h);
  };
  ctx.beginPath();
  line(0,1,true);line(0,0);line(1,0);line(1,1);line(0,1);
  ctx.lineWidth=1.4;
  ctx.strokeStyle='rgba(147,244,236,.47)';
  ctx.stroke();
  ctx.beginPath();
  for(let j=0;j<=75;j++){
    const t=j/75;
    line(t,1,true);
    line(t,1-(j%5===0?.021:.009));
  }
  ctx.strokeStyle='rgba(172,253,242,.66)';
  ctx.stroke();

}

export function Bathymetry({areas,selected,onPick,tour=false,onCompare}: {onCompare?:()=>void; areas:Area[]; selected:string; tour?:boolean; onPick:(id:string)=>void}){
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
      {onCompare && <button className="ut-rank" onClick={onCompare}><svg aria-hidden viewBox="0 0 18 18" width="18" height="18"><path d="M2 4h14M2 9h10M2 14h6" fill="none" stroke="currentColor" strokeWidth="2"/></svg>Compare<span> areas</span></button>}
    </div>}
    <div className="ut-depth-map" role="group" aria-label="Select a product area">
      <canvas ref={canvas} aria-hidden/>
      {points.map(({area:a,x,y,h})=>{
        const {left,water}=project(x,y);
        const length=drop*Math.sqrt(h/max);
        return <button key={a.id} type="button" className="ut-station" data-low={y>.7 || undefined}
          aria-label={a.name+' '+fmtH(h)+' hours'} aria-pressed={selected===a.id}
          style={{left:left*100+'%',top:water*100+'%',height:length*100+'%'} as CSSProperties} onClick={()=>onPick(a.id)}>
          <span className="ut-station__name"><span>{a.name}</span>
            <strong>{fmtH(h)}<small> h</small></strong>
          </span>
          <i aria-hidden/><b aria-hidden/>
        </button>;
      })}
    </div>
    {areas.length>group && <div className="ut-depth-key">
        <button disabled={!page} onClick={()=>onPick(areas[(page-1)*group]!.id)}>Previous</button> {page+1}/{Math.ceil(areas.length/group)} <button disabled={(page+1)*group>=areas.length} onClick={()=>onPick(areas[(page+1)*group]!.id)}>Next</button>
    </div>}
  </>;
}
