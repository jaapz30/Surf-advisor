(async function(){
  const { SPOTS, fetchAllSpots, MODELS } = SWA.data;
  const { ensembleForSpot, areaBlendForSchok } = SWA.ens;
  const settings = SWA.settings.get();
  SWA.settings.uiInit(()=>{ location.reload(); });

  const notice = document.getElementById("notice");
  const noticeText = document.getElementById("noticeText");
  document.getElementById("btnRetry").addEventListener("click", ()=> location.reload());
  const showError = msg => { notice.hidden=false; noticeText.textContent=msg; };

  function todayBerlin(){
    const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
    const p=Object.fromEntries(fmt.formatToParts(new Date()).map(x=>[x.type,x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }
  function weekdayNL(dateStr){
    const dt=new Date(dateStr+"T12:00:00");
    const fmt=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Berlin', weekday:'long'});
    const w=fmt.format(dt);
    return w.charAt(0).toUpperCase()+w.slice(1);
  }
  const today = todayBerlin();

  function weatherIconForCloud(avgCloud){
    if(!Number.isFinite(avgCloud)) return "weather-partly.svg";
    if(avgCloud < 20) return "weather-sun.svg";
    if(avgCloud < 60) return "weather-partly.svg";
    if(avgCloud < 85) return "weather-cloud.svg";
    return "weather-overcast.svg";
  }
  function degToCompass(deg){
    const dirs=['N','NO','O','ZO','Z','ZW','W','NW'];
    const idx = Math.round(((deg%360)+360)%360 / 45) % 8;
    return dirs[idx];
  }
  function relBand(r){
    if(r>=75) return {cls:'rel-high', label:'hoog'};
    if(r>=60) return {cls:'rel-fair', label:'redelijk'};
    if(r>=50) return {cls:'rel-doubt', label:'twijfel'};
    return {cls:'rel-low', label:'onbetrouwbaar'};
  }
  const avg = (arr)=> arr.length? arr.reduce((a,b)=>a+b,0)/arr.length : NaN;

  try{
    const {spots, errors} = await fetchAllSpots();
    if(errors.length) console.warn("Fetch warnings:", errors);

    const perSpot = {};
    Object.entries(spots).forEach(([name, data])=>{
      perSpot[name] = SWA.ens.ensembleForSpot(name, data.seriesByModel);
    });

    // Health check
    (function renderHealth(){
      const container = document.getElementById("healthCards"); if(!container) return;
      container.innerHTML = "";
      Object.entries(spots).forEach(([spotName, payload])=>{
        const sbm = payload?.seriesByModel || {};
        let ok=0; const chips=[];
        MODELS.forEach(m=>{
          const s = sbm[m];
          const good = !!(s && Array.isArray(s.time) && s.time.length>0);
          if(good) ok++;
          chips.push(`<span class="chip ${good?'ok':'miss'}">${m.replaceAll('_','-')}</span>`);
        });
        const card = document.createElement('div'); card.className = "hcard";
        card.innerHTML = `<h4>${spotName}</h4><div class="small">Modellen geladen: <b>${ok}/${MODELS.length}</b></div><div class="chips">${chips.join('')}</div>`;
        container.appendChild(card);
      });
    })();

    // Active models used for Schokkerhaven (today, 07:00–17:00)
    (function renderActive(){
      const wrap = document.getElementById('activeModelsSummary'); if(!wrap) return;
      const raw = spots['Schokkerhaven']?.seriesByModel || {};
      const active = [];
      Object.keys(raw).forEach(m=>{
        const s = raw[m]; if(!s||!s.time) return;
        for(let i=0;i<s.time.length;i++){
          const t=s.time[i]; const h=t.slice(11,16);
          if(t.startsWith(today) && h>='07:00' && h<='17:00' && Number.isFinite(s.wsp?.[i])) { active.push(m); break; }
        }
      });
      wrap.innerHTML = `<b>Actief gebruikt (Schokkerhaven, 07:00–17:00):</b> ${active.length? active.map(x=>x.replaceAll('_','-')).join(', ') : '—'}`;
    })();

    const schokBlend = SWA.ens.areaBlendForSchok(perSpot["Schokkerhaven"], { Ketelhaven:perSpot["Ketelhaven"], Marknesse:perSpot["Marknesse"] }) || perSpot["Schokkerhaven"];

    const inWindow = (iso) => iso.slice(0,10)===today && (iso.slice(11,16) >= "07:00") && (iso.slice(11,16) <= "17:00");

    // Ranking
    const BEST_LIST = ["Schokkerhaven","Lelystad","Urk","Stavoren"];
    function best3hAvg(series){
      const idxs = series.time.map((t,i)=> inWindow(t)? i : -1).filter(i=> i>=0);
      let best=-Infinity;
      for(let k=0;k<idxs.length-2;k++){
        const three = [idxs[k], idxs[k+1], idxs[k+2]];
        const vals = three.map(i=> series.wsp[i]).filter(Number.isFinite);
        if(vals.length===3){
          const av=(vals[0]+vals[1]+vals[2])/3;
          if(av>best) best=av;
        }
      }
      return best;
    }
    const row = document.getElementById("bestSpots"); row.innerHTML="";
    const ranking = BEST_LIST.map(name=>{
      const s = (name==="Schokkerhaven") ? schokBlend : perSpot[name];
      const three = s? best3hAvg(s) : -Infinity;
      const idxs = s? s.time.map((t,i)=> inWindow(t)? i : -1).filter(i=> i>=0) : [];
      const rmean = idxs.length? Math.round(avg(idxs.map(i=> s.rel?.[i]||0))) : 0;
      const peak = idxs.length? Math.max(...idxs.map(i=> s.wsp[i])) : 0;
      return [name, three, rmean, peak, s];
    }).sort((a,b)=> b[1]-a[1] || b[2]-a[2] || b[3]-a[3]);

    ranking.forEach(([name,_,__ , ___, series], idx)=>{
      if(!series) return;
      const idxs = series.time.map((t,i)=> inWindow(t)? i : -1).filter(i=> i>=0);
      const wmean = idxs.length? Math.round(avg(idxs.map(i=>series.wsp[i]))):0;
      const wpeak = idxs.length? Math.round(Math.max(...idxs.map(i=>series.wsp[i]))):0;
      const gmean = idxs.length? Math.round(avg(idxs.map(i=>series.gust[i]))):0;
      const rmean = idxs.length? Math.round(avg(idxs.map(i=>series.rel?.[i]||0))):0;
      const cmean = idxs.length? Math.round(avg(idxs.map(i=>series.cloud?.[i]||0))):NaN;
      const dvals = idxs.map(i=>series.wdir[i]).filter(Number.isFinite);
      const dmean = dvals.length? Math.round((function(degs){ const rad=degs.map(d=>d*Math.PI/180); const X=rad.reduce((a,r)=>a+Math.cos(r),0)/rad.length; const Y=rad.reduce((a,r)=>a+Math.sin(r),0)/rad.length; let d=Math.atan2(Y,X)*180/Math.PI; if(d<0)d+=360; return d; })(dvals)) : NaN;
      const compass = Number.isFinite(dmean)? degToCompass(dmean) : "—";
      let best=null; for(let a=0;a<idxs.length-1;a++){ let b=a; while(b<idxs.length && series.wsp[idxs[b]]>=settings.threshold) b++; const len=b-a; if(len>=2){ const from=idxs[a], to=idxs[b-1]; const avgW=avg(series.wsp.slice(from,to+1)); const score=avgW*(avg(series.rel.slice(from,to+1))/100); if(!best||score>best.score) best={from,to,avgW,score}; a=b; } }
      const bestText = best? `${series.time[best.from].slice(11,16)}–${series.time[best.to].slice(11,16)} (${Math.round(best.avgW)} kn)` : "";
      const h2 = (function(){ let best=null; for(let k=0;k<idxs.length-1;k++){ const i=idxs[k], j=idxs[k+1]; const w1=series.wsp[i], w2=series.wsp[j]; if(Number.isFinite(w1)&&Number.isFinite(w2)){ const a=(w1+w2)/2; if(!best||a>best.avg){ best={from:i,to:j,avg:a}; } } } return best? `${series.time[best.from].slice(11,16)}–${series.time[best.to].slice(11,16)} (${Math.round(best.avg)} kn)` : ""; })();
      const gavg = (function(){ const vals = idxs.map(i=>{ const w=series.wsp[i], g=series.gust[i]; return (Number.isFinite(w)&&Number.isFinite(g))? Math.max(0, Math.min(1, (g-w)/Math.max(w,1))) : NaN; }).filter(Number.isFinite); return vals.length? avg(vals):NaN; })();
      const gperc = Number.isFinite(gavg)? Math.round(gavg*100):0;
      const gb = (function(g){ if(!Number.isFinite(g)) return {cls:'gust-mid',label:'—'}; if(g<=0.18) return {cls:'gust-low',label:'Niet vlagerig'}; if(g<=0.30) return {cls:'gust-mid',label:'Licht vlagerig'}; if(g<=0.42) return {cls:'gust-mid',label:'Redelijk vlagerig'}; return {cls:'gust-high',label:'Erg vlagerig'}; })(gavg);
      const icon = weatherIconForCloud(cmean);
      const el=document.createElement("div"); el.className="tile"+(best?' ok':'');
      el.innerHTML = `
        <div class="tile-head"><img class="wicon" src="assets/${icon}" alt="weericoon"/><span class="name">${name}</span>${idx===0?'<img src="assets/trophy.svg" class="trophy" alt="beste"/>':''}</div>
        <div class="metrics">
          <span class="kv"><b>${wmean} kn</b> wind<em> (gem.)</em></span>
          <span class="kv"><b>${wpeak} kn</b> piek</span>
          <span class="kv"><b>${gmean} kn</b> vlagen<em> (gem.)</em></span>
          <span class="kv">richting <b>${compass}</b></span>
        </div>
        <div class="summary-block">
          ${bestText? `<div>Beste tijd: <b>${bestText}</b></div>` : ''}
          ${h2? `<div>Hardste 2u: <b>${h2}</b></div>`:''}
        </div>
        <div class="badge-row">
          <div class="rel"><div class="label"><span>Betrouwbaarheid</span><b>${rmean}% • ${relBand(rmean).label}</b></div><div class="bar-wrap"><div class="bar ${relBand(rmean).cls}" style="width:${rmean}%"></div></div></div>
          <div class="gust"><div class="label"><span>Vlagerigheid</span><b>${Math.round(gperc)}%</b> • ${gb.label}</div><div class="bar-wrap"><div class="bar ${gb.cls}" style="width:${gperc}%"></div></div></div>
        </div>
        <details><summary class="summary-title">Daggrafiek (07:00–17:00)</summary><div class="chart-wrap tight"><canvas height="160"></canvas></div></details>`;
      const labels=[]; const w=[], g=[];
      for(let h=7; h<=17; h++){ const hh=String(h).padStart(2,'0'); const i=series.time.findIndex(t=> t.startsWith(today+'T'+hh)); labels.push(hh+':00'); if(i>=0){ w.push(series.wsp[i]); g.push(series.gust[i]); } else { w.push(NaN); g.push(NaN); } }
      SWA.charts.dayChart(el.querySelector('canvas'), labels, w, g);
      row.appendChild(el);
    });

    // 7 days Schokkerhaven
    const schok = schokBlend;
    const daysWrap = document.getElementById("days"); daysWrap.innerHTML="";
    if(schok){
      const byDate={}; schok.time.forEach((iso,i)=>{ const d=iso.slice(0,10); (byDate[d]??=[]).push(i); });
      const dates = Object.keys(byDate).filter(d=> d>=today).slice(0,7);
      dates.forEach((d)=>{
        const indices = byDate[d].filter(i=>{ const h=schok.time[i].slice(11,16); return h>='07:00' && h<='17:00'; });
        const wmean = indices.length? Math.round(avg(indices.map(i=>schok.wsp[i]))):0;
        const wpeak = indices.length? Math.round(Math.max(...indices.map(i=>schok.wsp[i]))):0;
        const gmean = indices.length? Math.round(avg(indices.map(i=>schok.gust[i]))):0;
        const rmean = indices.length? Math.round(avg(indices.map(i=>schok.rel?.[i]||0))):0;
        const cmean = indices.length? Math.round(avg(indices.map(i=>schok.cloud?.[i]||0))):NaN;
        const dvals = indices.map(i=>schok.wdir[i]).filter(Number.isFinite);
        const dmean = dvals.length? Math.round((function(degs){ const rad=degs.map(d=>d*Math.PI/180); const X=rad.reduce((a,r)=>a+Math.cos(r),0)/rad.length; const Y=rad.reduce((a,r)=>a+Math.sin(r),0)/rad.length; let dd=Math.atan2(Y,X)*180/Math.PI; if(dd<0) dd+=360; return dd; })(dvals)) : NaN;
        const compass = Number.isFinite(dmean)? degToCompass(dmean) : "—";
        let best=null; for(let a=0;a<indices.length-1;a++){ let b=a; while(b<indices.length && schok.wsp[indices[b]]>=settings.threshold) b++; const len=b-a; if(len>=2){ const from=indices[a], to=indices[b-1]; const avgW=avg(schok.wsp.slice(from,to+1)); const score=avgW*(avg(schok.rel.slice(from,to+1))/100); if(!best||score>best.score) best={from,to,avgW,score}; a=b; } }
        const bestText = best? `${schok.time[best.from].slice(11,16)}–${schok.time[best.to].slice(11,16)} (${Math.round(best.avgW)} kn)` : "";
        const h2 = (function(){ let best=null; for(let k=0;k<indices.length-1;k++){ const i=indices[k], j=indices[k+1]; const w1=schok.wsp[i], w2=schok.wsp[j]; if(Number.isFinite(w1)&&Number.isFinite(w2)){ const a=(w1+w2)/2; if(!best||a>best.avg){ best={from:i,to:j,avg:a}; } } } return best? `${schok.time[best.from].slice(11,16)}–${schok.time[best.to].slice(11,16)} (${Math.round(best.avg)} kn)` : ""; })();
        const gavg = (function(){ const vals = indices.map(i=>{ const w=schok.wsp[i], g=schok.gust[i]; return (Number.isFinite(w)&&Number.isFinite(g))? Math.max(0, Math.min(1, (g-w)/Math.max(w,1))) : NaN; }).filter(Number.isFinite); return vals.length? avg(vals):NaN; })();
        const gperc = Number.isFinite(gavg)? Math.round(gavg*100):0;
        const gb = (function(g){ if(!Number.isFinite(g)) return {cls:'gust-mid',label:'—'}; if(g<=0.18) return {cls:'gust-low',label:'Niet vlagerig'}; if(g<=0.30) return {cls:'gust-mid',label:'Licht vlagerig'}; if(g<=0.42) return {cls:'gust-mid',label:'Redelijk vlagerig'}; return {cls:'gust-high',label:'Erg vlagerig'}; })(gavg);
        const icon = weatherIconForCloud(cmean);
        const dayEl=document.createElement("div"); dayEl.className="tile"+(best?' ok':'');
        dayEl.innerHTML = `<div class="tile-head"><img class="wicon" src="assets/${icon}" alt="weericoon"/><span class="name">${weekdayNL(d)}</span><span class="trophy" style="opacity:0"></span></div>
          <div class="metrics"><span class="kv"><b>${wmean} kn</b> wind<em> (gem.)</em></span><span class="kv"><b>${wpeak} kn</b> piek</span><span class="kv"><b>${gmean} kn</b> vlagen<em> (gem.)</em></span><span class="kv">richting <b>${compass}</b></span></div>
          ${bestText? `<div class="summary-block"><div>Beste tijd: <b>${bestText}</b></div></div>` : ""}
          ${h2? `<div class="summary-block"><div>Hardste 2u: <b>${h2}</b></div></div>`:""}
          <div class="badge-row"><div class="rel"><div class="label"><span>Betrouwbaarheid</span><b>${rmean}% • ${relBand(rmean).label}</b></div><div class="bar-wrap"><div class="bar ${relBand(rmean).cls}" style="width:${rmean}%"></div></div></div><div class="gust"><div class="label"><span>Vlagerigheid</span><b>${Math.round(gperc)}%</b> • ${gb.label}</div><div class="bar-wrap"><div class="bar ${gb.cls}" style="width:${gperc}%"></div></div></div></div>
          <details><summary class="summary-title">Daggrafiek (07:00–17:00)</summary><div class="chart-wrap tight"><canvas height="150"></canvas></div></details>`;
        const canv = dayEl.querySelector("canvas");
        const labels=[]; const w2=[], g2=[];
        for(let h=7; h<=17; h++){ const hh=String(h).padStart(2,'0'); const i=schok.time.findIndex(t=> t.startsWith(d+'T'+hh)); labels.push(hh+':00'); if(i>=0){ w2.push(schok.wsp[i]); g2.push(schok.gust[i]); } else { w2.push(NaN); g2.push(NaN); } }
        SWA.charts.dayChart(canv, labels, w2, g2);
        daysWrap.appendChild(dayEl);
      });
    }

    const t = new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Berlin', dateStyle:'medium', timeStyle:'short'}).format(new Date());
    document.getElementById("lastUpdated").textContent = t;
  }catch(err){ console.error(err); showError("Fout bij laden data: "+String(err)); }
})();