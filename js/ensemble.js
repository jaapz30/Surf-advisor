(function(global){
  const MODELS = global.SWA.data.MODELS;
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:NaN;
  const std=a=>{ if(!a.length) return 0; const m=mean(a); return Math.sqrt(a.reduce((s,v)=>s+(v-m)*(v-m),0)/a.length); };
  const degAvg=arr=>{if(!arr.length)return NaN; const rad=arr.map(d=>d*Math.PI/180); const X=rad.reduce((a,r)=>a+Math.cos(r),0)/arr.length, Y=rad.reduce((a,r)=>a+Math.sin(r),0)/arr.length; let d=Math.atan2(Y,X)*180/Math.PI; if(d<0)d+=360; return d;};
  const median3=a=>a.map((v,i)=>{const A=a[i-1]??v,B=v,C=a[i+1]??v; return [A,B,C].sort((x,y)=>x-y)[1];});
  const spikeClamp=a=>a.map((v,i)=>{const L=a[i-1]??v,R=a[i+1]??v,M=(L+R)/2; return v>1.4*M?1.4*M:v;});
  function gustFix(w,g){ if(!Array.isArray(w)||!Array.isArray(g)) return g||[]; let x=g.map((v,i)=>Math.max(Number(v)||0,Number(w[i])||0)); x=median3(x); x=spikeClamp(x); x=x.map((v,i)=>Math.min(v,(Number(w[i])||0)*1.7)); x=x.map((v,i)=>Math.max(v,Number(w[i])||0)); return x; }

  const BIAS_KEY="swa_bias_v2"; const loadBias=()=>{try{return JSON.parse(localStorage.getItem(BIAS_KEY)||'{}');}catch(e){return {};}}; const saveBias=o=>localStorage.setItem(BIAS_KEY,JSON.stringify(o));
  function berlinNow(){ return new Date(new Date().toLocaleString('en-US',{timeZone:'Europe/Berlin'})); }
  function isoHourBerlin(d){ const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), da=String(d.getDate()).padStart(2,'0'), h=String(d.getHours()).padStart(2,'0'); return `${y}-${m}-${da}T${h}`; }

  function updateBiasFromHistory(spot, perModel){
    const bias=loadBias();
    const hours=new Set(); Object.values(perModel).forEach(s=>(s?.time||[]).forEach(t=>hours.add(t)));
    const base=[...hours].sort(); if(!base.length) return;
    const aligned={}; MODELS.forEach(m=>{ const s=perModel[m]; if(!s) return; const map=new Map(s.time.map((t,i)=>[t,i])); const wsp=base.map(t=>{const i=map.get(t); const v=i!=null?s.wsp[i]:NaN; return Number.isFinite(v)?v:NaN}); const gust=base.map(t=>{const i=map.get(t); const v=i!=null?s.gust[i]:NaN; return Number.isFinite(v)?v:NaN}); aligned[m]={time:base,wsp, gust}; });
    const nowHour=isoHourBerlin(berlinNow()); const idxEnd=base.findIndex(t=>t.startsWith(nowHour)); const last=idxEnd>0?idxEnd-1:base.length-1; if(last<0) return;
    function med(vals){ const v=vals.filter(Number.isFinite).sort((a,b)=>a-b); return v.length? v[Math.floor(v.length/2)] : NaN; }
    const proxyW=base.map((_,i)=> med(MODELS.map(m=>aligned[m]?.wsp?.[i])));
    const proxyG=base.map((_,i)=> med(MODELS.map(m=>aligned[m]?.gust?.[i])));
    const look=Math.min(48,last+1); const start=Math.max(0,last-look+1);
    MODELS.forEach(m=>{ const s=aligned[m]; if(!s) return; const rW=[],rG=[]; for(let i=start;i<=last;i++){ const pw=proxyW[i],pg=proxyG[i], mw=s.wsp[i], mg=s.gust[i]; if(Number.isFinite(pw)&&Number.isFinite(mw)) rW.push(mw-pw); if(Number.isFinite(pg)&&Number.isFinite(mg)) rG.push(mg-pg); } const bW=(rW.length?mean(rW):0), bG=(rG.length?mean(rG):0); const prev=(bias[spot]?.[m])||{w:0,g:0}; bias[spot] ||= {}; bias[spot][m]={w:0.9*prev.w+0.1*bW, g:0.9*prev.g+0.1*bG}; });
    saveBias(bias);
  }
  function applyBias(spot,model,wsp,gust){
    const b=(loadBias()?.[spot]?.[model])||{w:0,g:0};
    const outW=wsp.map(v=>{ const cap=Math.abs(v)*0.2; return v - Math.max(-cap, Math.min(cap, b.w)); });
    const outG=gust.map(v=>{ const cap=Math.abs(v)*0.3; return v - Math.max(-cap, Math.min(cap, b.g)); });
    return {wsp:outW, gust:outG};
  }

  function hourAhead(iso){ const now=berlinNow(); const t=new Date(iso.replace('Z','')); return (t-now)/(1000*60*60); }

  function modelWeight(model, h){
    let w=1.0; if(model==='knmi_seamless') w+=0.10;
    if(h<=6){ if(model==='knmi_harmonie_arome_netherlands') w*=2.0; if(model==='icon_d2') w*=1.8; }
    else if(h<=48){ if(model==='ecmwf_ifs025') w*=2.0; if(model==='icon_eu') w*=1.5; }
    else { if(model==='ecmwf_ifs025') w*=1.7; if(model==='gfs_global') w*=1.7; }
    return w;
  }

  function ensembleForSpot(spot, perModel){
    updateBiasFromHistory(spot, perModel);
    let base=null; for(const m of Object.keys(perModel)){ const s=perModel[m]; if(s && (!base || (s.time?.length||0) > base.length)) base=s.time; }
    if(!base) return null;
    const wsp=[], gust=[], wdir=[], rel=[], cloud=[];
    for(let i=0;i<base.length;i++){
      const iso = base[i];
      const h = hourAhead(iso);
      const valsW=[], valsG=[], valsD=[], valsC=[], weights=[];
      for(const m of Object.keys(perModel)){
        const s=perModel[m]; if(!s) continue;
        const j=s.time.indexOf(iso); if(j<0) continue;
        const wv=s.wsp[j], gv=s.gust[j], dv=s.wdir[j], cv=s.cloud[j];
        if(!Number.isFinite(wv) || !Number.isFinite(gv) || !Number.isFinite(dv)) continue;
        const gfix = gustFix([wv],[gv])[0];
        const {wsp:wb, gust:gb} = applyBias(spot, m, [wv], [gfix]);
        const w=wb[0], g=gb[0];
        valsW.push(w); valsG.push(g); valsD.push(dv); valsC.push(Number.isFinite(cv)?cv:NaN);
        weights.push(modelWeight(m, h));
      }
      const Wsum = weights.reduce((x,y)=>x+y,0) || 1;
      const w = valsW.length? valsW.reduce((x,v,k)=> x + v*weights[k],0)/Wsum : NaN;
      const g = valsG.length? valsG.reduce((x,v,k)=> x + v*weights[k],0)/Wsum : NaN;
      const d = degAvg(valsD);
      const c = (function(arr,wt){ let s=0,ws=0; arr.forEach((v,k)=>{ if(Number.isFinite(v)){ s+=v*wt[k]; ws+=wt[k]; } }); return ws? s/ws : NaN; })(valsC,weights);
      const gf = (Number.isFinite(g)&&Number.isFinite(w))? Math.min(Math.max(g,w), w*1.7) : (Number.isFinite(w)? w : g);
      wsp.push(w); gust.push(gf); wdir.push(d); cloud.push(c);
      const m = (valsW.length? mean(valsW) : 0); const sdev = (valsW.length? Math.sqrt(valsW.reduce((S,v)=>S+(v-m)*(v-m),0)/valsW.length):0); const baseRef = m<5?5:m;
      let R = 100 * (1 - Math.tanh((sdev/baseRef) / 0.6));
      const coverage = Math.sqrt((valsW.length||0)/7); R *= coverage;
      if(h>48){ const over = Math.min(96, h-48); R -= (over/96)*10; }
      R = Math.max(35, Math.min(95, R)); rel.push(Math.round(R));
    }
    const relSm = rel.map((v,i)=>{ const a=i>0?rel[i-1]:v, c=(i+1<rel.length?rel[i+1]:v); return Math.round((a+v+c)/3); });
    return {time:base.slice(), wsp, gust, wdir, rel:relSm, cloud};
  }

  function areaBlendForSchok(schok, neighbors){
    const first = schok || neighbors.Ketelhaven || neighbors.Marknesse; if(!first) return null;
    const base=first.time.slice(); const wsp=[],gust=[],wdir=[],rel=[],cloud=[];
    for(let i=0;i<base.length;i++){
      const pick=(s)=>({w:s?.wsp?.[i], g:s?.gust?.[i], d:s?.wdir?.[i], r:s?.rel?.[i], c:s?.cloud?.[i]});
      const s1=pick(schok), s2=pick(neighbors.Ketelhaven), s3=pick(neighbors.Marknesse);
      const wvals=[s1.w,s2.w,s3.w].filter(Number.isFinite);
      const gvals=[s1.g,s2.g,s3.g].filter(Number.isFinite);
      const dvals=[s1.d,s2.d,s3.d].filter(Number.isFinite);
      const rvals=[s1.r,s2.r,s3.r].filter(Number.isFinite);
      const cvals=[s1.c,s2.c,s3.c].filter(Number.isFinite);
      const w = wvals.length? (wvals[0]*1 + (wvals[1]||0)*0.5 + (wvals[2]||0)*0.5)/(1+0.5+0.5) : NaN;
      const g = gvals.length? (gvals[0]*1 + (gvals[1]||0)*0.5 + (gvals[2]||0)*0.5)/(1+0.5+0.5) : NaN;
      const d = dvals.length? degAvg(dvals) : NaN;
      const r = rvals.length? Math.round(rvals.reduce((x,y)=>x+y,0)/rvals.length) : NaN;
      const c = cvals.length? Math.round(cvals.reduce((x,y)=>x+y,0)/cvals.length) : NaN;
      wsp.push(Number.isFinite(w)? w*1.02 : NaN); gust.push(Number.isFinite(g)? Math.max(g,w):NaN); wdir.push(d); rel.push(r); cloud.push(c);
    }
    return {time:base, wsp, gust, wdir, rel, cloud};
  }
  global.SWA=global.SWA||{}; global.SWA.ens={ ensembleForSpot, areaBlendForSchok };
})(window);