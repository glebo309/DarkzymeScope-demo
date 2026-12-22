/* Evaluate saved Analysis evidence with the native page's three population rules. */
(() => {
  "use strict";
  const tierDefaults=["strict","review"], annDefaults=["hypothetical","characterized","putative"];
  const numeric=x=>x==null?0:Number(x);
  const desc=(a,b,key)=>numeric(b[key])-numeric(a[key]);
  const rank=(a,b)=>desc(a,b,"idf")||(a.rmsd??Infinity)-(b.rmsd??Infinity);
  const defaults=()=>({tier:[...tierDefaults],ann:[...annDefaults],scope:"all",idf:0,rmsd:2,seq:100,plddt:0,tm:0,convergent:false,invisible:false,mode:"overall",color:"class"});
  function unpack(data){
    for(const k of ["primary","fs","ghost"]){
      const cols=Object.entries(data[k]);
      const n=cols[0][1].indices?.length??cols[0][1].length;
      data[k]=Array.from({length:n},(_,i)=>Object.fromEntries(cols.map(([c,vs])=>[c,Array.isArray(vs)?vs[i]:vs.values[vs.indices[i]]])));
    }
    return data;
  }
  function distinct(rows,key="protein_id"){
    const seen=new Set();return rows.filter(r=>{const v=r[key];if(seen.has(v))return false;seen.add(v);return true;});
  }
  function groupsBy(rows,key){
    const groups=new Map();
    for(const r of rows){const v=r[key];if(v==null)continue;if(!groups.has(v))groups.set(v,[]);groups.get(v).push(r);}
    return groups;
  }
  function groupmax(rows,key,fallback=-Infinity){return rows.reduce((m,r)=>r[key]==null?m:Math.max(m,r[key]),fallback);}
  function selectTop(ranked, groups, mode,n) {
    if(mode==="overall")return distinct(ranked).slice(0,n);
    return groups.flatMap(([,rs])=>distinct(rs).slice(0,n));
  }
  function evaluate(data,s){
    const anns=s.ann.length?s.ann:annDefaults,tiers=s.tier.length?s.tier:tierDefaults;
    function population(name){
      const scoped=s.scope==="all"?data[name]:data[name].filter(r=>r[s.scope]);
      const scale=groupmax(scoped,"best_seq_id")<=1?100:1;
      const rmsd=s.rmsd||999,seq=s.seq||100,limitRmsd=rmsd<groupmax(scoped,"rmsd");
      return scoped.filter(r=>{
        if(name!=="fs" && (numeric(r.idf)<s.idf || (limitRmsd&&(r.rmsd??999)>rmsd) || !tiers.includes((r.quality_tier||"review").toLowerCase())))return false;
        if(numeric(r.best_tm)<s.tm||(seq<100&&numeric(r.best_seq_id)*scale>seq)||numeric(r.plddt)<s.plddt)return false;
        if(name==="primary" && s.convergent && !r.convergent)return false;
        return (!s.invisible||r.blast_status==="no_hit")&&anns.includes((r.annotation_status||"").toLowerCase());
      });
    }
    const original=population("primary"),primary=original.slice().sort(rank),fs=population("fs"),ghost=population("ghost");
    const groups=Array.from(groupsBy(primary,"enzyme_class")).sort(([a,ar],[b,br])=>desc(ar[0],br[0],"idf")||a.localeCompare(b));
    const unique=distinct(primary);
    return {primary,fs,ghost,unique,groups,top:selectTop(primary,groups,s.mode,s.mode==="overall"?30:5),
      scatterTop:new Set(selectTop(primary,groups,s.mode,10).map(r=>r.protein_id)),
      scatter:distinct(original.slice().sort((a,b)=>desc(a,b,"idf"))),
      blast:distinct([...original,...fs,...ghost]).reduce((acc,r)=>{acc[r.blast_status]=(acc[r.blast_status]||0)+1;return acc;},{})};
  }
  if(typeof module!=="undefined")module.exports={evaluate,unpack,defaults};
  if(typeof window==="undefined")return;

  const datasets=new Map();
  const ids={idf:"min-idf",rmsd:"max-rmsd",tm:"min-tm",seq:"max-seqid",plddt:"min-plddt"};
  const fmt=n=>n.toLocaleString("en-US");
  function message(parent,text,show){
    if(!parent)return;
    let node=parent.querySelector(":scope > [data-analysis-empty]");
    if(!node && show){
      node=document.createElement("div");node.dataset.analysisEmpty="";node.style.cssText="padding:12px 16px;color:#55524d;font-size:.85rem";parent.append(node);
    }
    if(node){node.textContent=text;node.hidden=!show;}
  }
  function counts(rows){
    const map=new Map();for(const r of rows)map.set(r.protein_id,(map.get(r.protein_id)||0)+1);return map;
  }
  function primaryRecord(r,n){
    const rounded=(v,d)=>v==null?null:Number(v.toFixed(d));
    return {protein_id:r.protein_id,protein_name:r.protein_name,enzyme_class:r.enzyme_class,idf:rounded(r.idf,0),
      rmsd:rounded(r.rmsd,2),motifs:n,best_tm:r.best_tm>0?rounded(r.best_tm,3):null,plddt:rounded(r.plddt,0),
      evidence:r.convergent?"Convergent":"Motif-only", tier:(r.quality_tier||"review").toUpperCase()};
  }
  function setTable(box,rows,empty="No candidates match current filters."){
    if(!box)return;
    const table=box.querySelector(".dash-table-container");
    if(table){table.hidden=rows.length===0;window.setNativeTableRows(table,rows);}
    message(box,empty,!rows.length);
  }

  window.bindAnalysisFilters=async function(root,org){
    if(!datasets.has(org))datasets.set(org,fetch("data/"+org+"/analysis-filters.json").then(r=>{
      if(!r.ok)throw Error("Unable to load saved Analysis evidence");return r.json();
    }).then(unpack).catch(e=>{datasets.delete(org);throw e;}));
    const data=await datasets.get(org);
    if(!root.isConnected)return;
    const el=id=>root.querySelector("#bench-"+id), state=defaults(), cards=el("class-cards");
    const classCards=new Map([...cards.querySelectorAll("details")].map(d=>[JSON.parse(d.querySelector("summary").id).index,d]));
    const baseCard=classCards.values().next().value?.cloneNode(true);
    const inputs={},maxima={};
    let result,byClass,latestPlot=0;
    const fmtRows=rows=>{const c=counts(rows);return distinct(rows).map(r=>primaryRecord(r,c.get(r.protein_id)));};
    function enable(n){
      if(!n)return;
      n.inert=false;n.removeAttribute("inert");n.removeAttribute("aria-disabled");
      if("disabled" in n)n.disabled=false;
      if(n.title?.includes("installed dashboard"))n.removeAttribute("title");
    }
    function renderSlider(key){
      const {box,input,handle}=inputs[key], value=state[key],pct=100*value/maxima[key];
      input.value=value;input.style.width=Math.max(4,String(value).length+1)+"ch";
      if(handle){
        handle.setAttribute("aria-valuenow",value);
        handle.parentElement.style.left="calc("+pct+"% + "+(8-.16*pct)+"px)";
        const tip=handle.querySelector(".dash-slider-tooltip div");if(tip)tip.textContent=value;
      }
      const track=box.querySelector(".dash-slider-range");if(track){track.style.left="0%";track.style.right=(100-pct)+"%";}
    }
    function slide(key,value){
      const {input}=inputs[key],step=Number(input.step);
      if(!Number.isFinite(value))return;
      state[key]=Math.max(0,Math.min(maxima[key],Number((Math.round(value/step)*step).toFixed(4))));
      renderSlider(key);update();
    }
    for(const [key,id] of Object.entries(ids)){
      const box=el(id),input=box.querySelector('input[type="number"]'),handle=box.querySelector('[role="slider"]');
      enable(input);enable(handle);inputs[key]={box,input,handle};maxima[key]=Number(input.max);
      state[key]=Number(input.value || input.getAttribute("value"));
      input.addEventListener("input",()=>{ if(input.value!=="")slide(key,Number(input.value)); });
      input.addEventListener("change",()=>slide(key,Number(input.value)));
      const track=box.querySelector(".dash-slider-root");
      track.addEventListener("pointerdown",event=>{
        if(event.button!==0)return;event.preventDefault();track.setPointerCapture(event.pointerId);
        const rect=track.getBoundingClientRect();
        const set=e=>{ state[key]=Math.max(0,Math.min(maxima[key],Number((Math.round((e.clientX-rect.left-8)*maxima[key]/Math.max(1,rect.width-16)/Number(input.step))*Number(input.step)).toFixed(4))));renderSlider(key); };
        set(event);track.onpointermove=set;
        track.onpointerup=()=>{ track.onpointermove=null;track.onpointerup=null;update(); };
      });
      handle?.addEventListener("keydown",e=>{
        const increment={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key];
        if(increment){e.preventDefault();slide(key,state[key]+increment*Number(input.step));}
        if(e.key==="Home"||e.key==="End"){e.preventDefault();slide(key,e.key==="Home"?0:maxima[key]);}
      });
    }
    function pills(key,labels){
      for(const label of labels){const btn=el(key+"-"+label);enable(btn);
        btn.onclick=()=>{state[key]=state[key].includes(label)?state[key].filter(l=>l!==label):[...state[key],label];update();};
      }
    }
    pills("tier",["strict","review","explore"]);pills("ann",annDefaults);
    for(const scope of ["all","enzymes","biocat"]){
      const btn=el("scope-"+scope);enable(btn);btn.onclick=()=>{state.scope=scope;update();};
    }
    for(const [id,key] of [["convergent-only","convergent"],["blast-invisible","invisible"]]){
      const input=el(id).querySelector("input");enable(input);input.removeAttribute("readonly");
      input.onchange=()=>{state[key]=input.checked;update();};
    }
    const reset=el("reset-all");enable(reset);reset.tabIndex=0;reset.setAttribute("role","button");
    reset.onclick=()=>{const mode=state.mode,color=state.color;Object.assign(state,defaults(),{mode,color,rmsd:maxima.rmsd});
      for(const k of Object.keys(ids))renderSlider(k);update();};
    reset.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();reset.click();}};
    const leaderboard=el("lb-toggle");enable(leaderboard);
    leaderboard.onclick=()=>{state.mode=state.mode==="overall"?"per_class":"overall";update();};

    function syncControls(){
      for(const [key,labels] of [["tier",["strict","review","explore"]],["ann",annDefaults]]){
        for(const v of labels){
          const b=el(key+"-"+v),selected=state[key].includes(v);b.classList.toggle("bench-pill-on",selected);b.setAttribute("aria-pressed",selected);
        }
      }
      for(const scope of ["all","enzymes","biocat"]){const b=el("scope-"+scope);b.classList.toggle("active",state.scope===scope);b.setAttribute("aria-pressed",state.scope===scope);}
      for(const [id,key] of [["convergent-only","convergent"],["blast-invisible","invisible"]]){
        const box=el(id);box.querySelector("input").checked=state[key];box.querySelector("label").setAttribute("aria-selected",state[key]);
      }
      leaderboard.textContent=state.mode==="overall"?"Per Class":"Overall";
      el("lb-subtitle").textContent=state.mode==="overall"?"— top by IDF across all classes":"— best from each class";
    }

    function updateCards(){
      for(const d of classCards.values())d.hidden=true;
      for(const [name,rows] of result.groups){
        let d=classCards.get(name);
        if(!d && baseCard){
          d=baseCard.cloneNode(true);const summary=d.querySelector("summary");
          summary.id=JSON.stringify({index:name,type:"bench-class-summary"});
          d.ontoggle=()=>{if(d.open)window.loadNativeSection(d,org);};classCards.set(name,d);
        }
        if(!d)continue;
        d.hidden=false;cards.append(d);
        const head=d.querySelector("summary>div").children;
        const unique=distinct(rows),nf=new Set(rows.map(r=>r.motif_family).filter(x=>x!=null)).size;
        const conv=unique.filter(r=>r.convergent).length;
        head[0].style.background=data.colors[name]||"#94a3b8";head[1].children[0].textContent=name;
        head[1].children[1].textContent=unique.length+" protein"+(unique.length===1?"":"s")+" · "+nf+" motif families · "+conv+" convergent";
        head[2].children[0].textContent="IDF "+numeric(rows[0].idf).toFixed(0);
        head[2].children[2].textContent="RMSD "+Math.min(...unique.map(r=>r.rmsd??Infinity)).toFixed(2);
        const mono=d.querySelector("summary .pm-mono");if(mono)mono.textContent="top "+rows[0].protein_id;
        if(d.open && d.querySelector(".dash-table-container"))setTable(d,fmtRows(rows));
      }
      message(cards,"No proteins match current filters.",!result.groups.length);
      const fsSection=el("foldseek-only-section")?.querySelector("details"),ghostSection=el("ghost-section")?.querySelector("details");
      const countSection=(section,n,total,noun)=>{
        const text=section?.querySelector("summary > div > span:nth-child(3)");
        if(text)text.textContent=" — "+fmt(n)+" "+noun+(n!==total&&total?" of "+fmt(total)+" total":"");
      };
      countSection(fsSection,result.fs.length,data.fs.length,"candidates");countSection(ghostSection,distinct(result.ghost).length,data.ghost.length,"proteins");
      if(fsSection?.open)updateFs(fsSection);
    }
    function updateFs(d){
      if(!d.querySelector(".dash-table-container"))return;
      const fs=result.fs.slice().sort((a,b)=>desc(a,b,"best_tm"));
      const rows=fs.map(r=>data.fsTable[r.protein_id]);
      setTable(d,rows,"No Foldseek-only candidates match current filters.");
      const stats=d.querySelector(":scope > div > span")?.parentElement;
      if(!stats)return;
      stats.hidden=!rows.length;
      if(!rows.length)return;
      const fields=stats.children;const avg=fs.reduce((n,r)=>n+numeric(r.best_tm),0)/fs.length;
      if(fields.length>=9){fields[0].textContent="Best TM "+numeric(fs[0].best_tm).toFixed(3);fields[2].textContent="Avg TM "+avg.toFixed(3);
        fields[4].textContent=fs.filter(r=>r.annotation_status==="hypothetical").length+" hypothetical";
        fields[6].textContent=fs.filter(r=>r.annotation_status==="characterized").length+" characterized";
        fields[8].textContent=fs.filter(r=>r.blast_status==="no_hit").length+" BLAST-invisible";}
    }
    function updateCount(){
      const spans=el("live-counts").children;
      spans[0].textContent=fmt(result.unique.length);
      spans[2].textContent="("+result.groups.length+" enzyme classes)";
      spans[4].textContent=fmt(result.blast.visible||0)+" BLAST-visible · "+fmt(result.blast.no_hit||0)+" BLAST-invisible · "+fmt(result.blast.untested||0)+" not searched";
      const n=[state.idf>0,state.rmsd<groupmax(data.primary,"rmsd"),state.tm>0,(state.seq||100)<100,state.plddt>0,state.convergent,state.invisible,state.scope!=="all"].filter(Boolean).length;
      el("filter-summary").textContent=fmt(result.unique.length)+" proteins"+(n?" · "+n+" filters active":"");
    }
    function update(){
      result=evaluate(data,state); byClass=new Map(result.groups);syncControls();updateCount();
      const n=counts(result.primary);
      setTable(el("top-discoveries"),result.top.map(r=>primaryRecord(r,n.get(r.protein_id))));
      updateCards();updatePlot();root.dataset.analysisCount=result.unique.length;
    }

    function updatePlot(){
      const rev=++latestPlot,d=el("scatter-details");
      const plot=d?.querySelector(".js-plotly-plot");
      if(!d?.open||!plot?.data)return;
      const colors=data.colors,points=result.scatter;
      const base=plot._analysisShell || (plot._analysisShell={layout:structuredClone(plot.layout),hover:plot.data[0]?.hovertemplate});
      const traces=[];
      const add=(subset,name,marker)=>{if(subset.length)traces.push({type:"scatter",mode:"markers",name,marker,
        x:subset.map(r=>numeric(r.best_tm)),y:subset.map(r=>Math.max(1,numeric(r.idf))),
        customdata:subset.map(r=>[r.protein_id,r.motif_family,r.rmsd,r.best_seq_id]),hovertemplate:base.hover});};
      if(state.color==="top"){
        add(points.filter(r=>!result.scatterTop.has(r.protein_id)),"All candidates",{color:"rgba(156,163,175,.25)",size:6,symbol:"circle",line:{width:.4,color:"rgba(156,163,175,.4)"}});
        add(points.filter(r=>result.scatterTop.has(r.protein_id)),"Top 10 by IDF",{color:"#dc2626",size:10,opacity:.95,symbol:"diamond",line:{width:1,color:"white"}});
      }else{
        const groups=groupsBy(points,"enzyme_class");
        for(const name of [...groups.keys()].sort())add(groups.get(name),name,{color:colors[name]||"#94a3b8",size:7,opacity:.8,symbol:"circle",line:{width:.5,color:"white"}});
      }
      el("scatter-mode-class")?.classList.toggle("active",state.color==="class");
      el("scatter-mode-top")?.classList.toggle("active",state.color==="top");
      const parent=el("scatter-content");plot.hidden=!points.length;message(parent,"No data for scatter plot.",!points.length);
      if(points.length)Plotly.react(plot,traces,structuredClone(base.layout),{responsive:true,displaylogo:false}).then(()=>{
        if(rev===latestPlot)d.dataset.analysisPoints=result.scatter.length;
      });
      else d.dataset.analysisPoints="0";
    }
    root.addEventListener("click",event=>{
      const mode=event.target.closest("#bench-scatter-mode-top,#bench-scatter-mode-class");if(!mode)return;
      state.color=mode.id.endsWith("-top")?"top":"class";updatePlot();
    });
    root.addEventListener("native-section-ready",event=>{
      const d=event.target;if(!result||!d.open)return;
      if(d.id==="bench-scatter-details"){updatePlot();return;}
      if(d.closest("#bench-class-cards")){const name=JSON.parse(d.querySelector("summary").id).index;setTable(d,fmtRows(byClass.get(name)||[]));}
      if(d.matches(".bench-fsonly-section"))updateFs(d);
    });
    // Reopening an already hydrated section has no loading event.
    root.addEventListener("toggle",event=>{
      const d=event.target;if(!d.open||!result)return;
      if(d.id==="bench-scatter-details")updatePlot();
      if(d.matches(".bench-fsonly-section"))updateFs(d);
      if(d.closest("#bench-class-cards") && d.querySelector(".dash-table-container")){
        const name=JSON.parse(d.querySelector("summary").id).index;setTable(d,fmtRows(byClass.get(name)||[]));
      }
    },true);
    update();
  };
})();
