/* Read-only interactions on the original rendered Dash controls. */
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const runs = new Map();
  const graphHandlers = new WeakMap();
  const route = (org, id) => "#/" + encodeURIComponent(org) + "/protein/" + encodeURIComponent(id);
  let listeners;
  let menu;

  function load(org) {
    if (!runs.has(org)) {
      const download = fetch("data/" + encodeURIComponent(org) + "/tables.json").then(async response => {
        if (!response.ok) throw Error("Could not load saved protein tables (" + response.status + ")");
        const run = await response.json();
        for (const id of ["protein-table", "candidates-table", "hits-table"]) {
          const table = run[id];
          table.records = table.rows.map(row => Object.fromEntries(table.keys.map((k,i) => [k,row[i]])));
          delete table.rows;
        }
        run.proteins = new Map(run["protein-table"].records.map(p => [p.id,p]));
        return run;
      }).catch(error => { runs.delete(org); throw error; });
      runs.set(org, download);
    }
    return runs.get(org);
  }
  window.lookupNativeProtein = async (org,id) => (await load(org)).proteins.get(id) || null;
  const lower = value => String(value ?? "").toLowerCase();
  const matches = (r,q) => [r.id,r.gene_name,r.protein_name].some(value => lower(value).includes(q));
  const count = value => value.toLocaleString("en-US");
  function put(id, text) { const el=byId(id); if (el) el.textContent=text; }
  function on(el, event, fn) {
    if (el) el.addEventListener(event,fn,{signal:listeners.signal});
  }
  function closeMenu() {
    if (menu) {
      menu.button.setAttribute("aria-expanded","false");
      menu.panel.remove();
      menu=null;
    }
  }

  function multiselect(id, options, changed) {
    const button=byId(id);
    const selected=new Set();
    if (!button) return selected;
    const label=button.querySelector(".dash-dropdown-value") || button;
    const placeholder=label.textContent;
    button.removeAttribute("disabled");
    on(button,"click",event => {
      event.preventDefault();
      if (menu?.button===button) { closeMenu(); return; }
      closeMenu();
      const panel=document.createElement("div");
      const rect=button.getBoundingClientRect();
      Object.assign(panel.style,{position:"fixed",left:rect.left+"px",top:rect.bottom+"px",minWidth:rect.width+"px",
        zIndex:1100,background:"white",color:"#111318",border:"1px solid #d5d1cb",padding:"6px 10px",maxHeight:"45vh",overflowY:"auto"});
      for (const value of options()) {
        if (!value) continue;
        const item=document.createElement("label"), check=document.createElement("input");
        item.style.display="block"; item.style.whiteSpace="nowrap"; item.style.cursor="pointer";
        check.type="checkbox"; check.checked=selected.has(value);
        check.onchange=() => {
          if (check.checked) selected.add(value); else selected.delete(value);
          label.textContent=selected.size ? Array.from(selected).join(", ") : placeholder;
          changed();
        };
        item.append(check,document.createTextNode(" "+value));
        panel.append(item);
      }
      document.body.append(panel); menu={button,panel}; button.setAttribute("aria-expanded","true");
    });
    return selected;
  }

  function globalSearch(org) {
    const wrap=byId("pm-search-wrapper"), input=byId("pm-search-input"), results=byId("pm-search-results");
    if (!wrap || !input || !results) return;
    input.value=""; results.replaceChildren(); wrap.classList.remove("pm-search-open");
    function close() { wrap.classList.remove("pm-search-open"); results.replaceChildren(); input.value=""; }
    on(byId("pm-search-toggle"),"click",() => {
      if (wrap.classList.contains("pm-search-open")) close();
      else { wrap.classList.add("pm-search-open"); input.focus(); }
    });
    on(document,"pointerdown",event => { if (!wrap.contains(event.target)) close(); });
    on(input,"keydown",event => {
      if (event.key==="Escape") close();
      if (event.key==="Enter") results.querySelector("a")?.click();
    });
    on(input,"input",async () => {
      const term=lower(input.value.trim()); results.replaceChildren();
      if (term.length<2) return;
      const run=await load(org);
      if (!input.isConnected || lower(input.value.trim())!==term) return;
      const order=r => lower(r.id)===term ? 0 : lower(r.id).startsWith(term) ? 1 : 2;
      const found=run["protein-table"].records.filter(r=>matches(r,term)).sort((a,b)=>order(a)-order(b)||a.id.localeCompare(b.id)).slice(0,8);
      if (!found.length) {
        const msg=document.createElement("div"); msg.className="pm-search-empty"; msg.textContent="No matches"; results.append(msg);
      }
      for (const row of found) {
        const a=document.createElement("a"),acc=document.createElement("span"),meta=document.createElement("span");
        a.href=route(org,row.id); a.className="pm-search-item";
        acc.className="pm-search-acc"; acc.textContent=row.id; meta.className="pm-search-meta";
        meta.textContent=[row.gene_name,row.protein_name].filter(Boolean).join(" · ").slice(0,70)||"—";
        a.append(acc,meta); results.append(a);
      }
    });
  }

  function displayCell(value,column) {
    if (value==null) return "";
    const format=column.format?.specifier;
    return typeof value==="number" && /^\.\df$/.test(format||"") ? value.toFixed(Number(format[1])) : String(value);
  }

  function bindTable(org, id, data, idColumn, pageSize, rowFor = value => value, fieldFor = (value,key) => value[key]) {
    const el=byId(id);
    if (!el) return () => {};
    const cols=data.columns;
    let tbody=el.querySelector(".cell-1-1 tbody") || el.querySelector("tbody");
    if (!tbody || !tbody.querySelector("th")) {
      const table=document.createElement("table"), head=document.createElement("tr");
      table.className="cell-table"; tbody=document.createElement("tbody");
      for (const col of cols) {
        const th=document.createElement("th"); th.dataset.dashColumn=col.id; th.textContent=col.name; head.append(th);
      }
      tbody.append(head); table.append(tbody); el.replaceChildren(table);
    }
    const header=tbody.querySelector("th").parentElement;
    const template=tbody.querySelector("td")?.parentElement.cloneNode(true);
    let records=data.records, page=0, field=null, order=1;
    const pageButtons=["first-page","previous-page","next-page","last-page"];
    const heads=Array.from(header.querySelectorAll("th[data-dash-column]"));
    function render() {
      const pages=Math.max(1,Math.ceil(records.length/pageSize)); page=Math.max(0,Math.min(page,pages-1));
      for (const tr of [...tbody.rows]) if (tr!==header) tr.remove();
      const rows=records.slice(page*pageSize,(page+1)*pageSize);
      const fragment=document.createDocumentFragment();
      for (const [i,entry] of rows.entries()) {
        const row=rowFor(entry);
        const tr=template?template.cloneNode(true):document.createElement("tr");
        tr.tabIndex=0; tr.dataset.protein=row[idColumn]; tr.style.cursor="pointer";
        tr.setAttribute("aria-label","Open protein "+row[idColumn]);
        for (const [j,column] of cols.entries()) {
          const td=tr.cells[j] || tr.insertCell();
          td.dataset.dashColumn=column.id; td.dataset.dashRow=String(i);
          (td.querySelector(".dash-cell-value")||td).textContent=displayCell(row[column.id],column);
          if (id==="protein-table") {
            td.style.color=({"hypothetical":"#e85d26","weak annotation":"#b8860b"})[row.status]||"#111318";
            td.style.fontWeight=["supported","characterized"].includes(row.status)?"700":"500";
          }
        }
        fragment.append(tr);
      }
      tbody.append(fragment);
      for (const [i,cls] of pageButtons.entries()) {
        const btn=el.querySelector("button."+cls); if (btn) btn.disabled=i<2?page===0:page===pages-1;
      }
      const last=el.querySelector(".page-number .last-page");
      const input=el.querySelector(".current-page");
      if (last) last.textContent=pages;
      if (input) { input.value=""; input.placeholder=String(page+1); }
      const shadow=el.querySelector(".current-page-shadow"); if (shadow) shadow.textContent=page+1;
      for (const th of heads) th.setAttribute("aria-sort",th.dataset.dashColumn===field?(order===1?"ascending":"descending"):"none");
    }
    function apply(next) {
      records=field ? next.slice() : next;
      if (field) records.sort((a,b)=>{
        const x=fieldFor(a,field),y=fieldFor(b,field);
        if (x==null || y==null) return (x==null)-(y==null);
        return order*(typeof x==="number" && typeof y==="number" ? x-y : String(x).localeCompare(String(y)));
      });
      page=0; render();
    }
    for (const th of heads) {
      th.style.cursor="pointer"; th.tabIndex=0;
      const sort=()=>{ order=field===th.dataset.dashColumn?-order:1; field=th.dataset.dashColumn; apply(records); };
      on(th,"click",sort); on(th,"keydown",event=>{if(event.key==="Enter")sort();});
    }
    const openRow=(event) => {
      const tr=event.target.closest("tr[data-protein]"); if (!tr) return;
      const target=route(org,tr.dataset.protein);
      if (event.ctrlKey||event.metaKey) window.open(target,"_blank","noopener"); else location.hash=target;
    };
    on(tbody,"click",openRow); on(tbody,"keydown",event=>{if(event.key==="Enter")openRow(event);});
    for (const [i,cls] of pageButtons.entries()) on(el.querySelector("button."+cls),"click",()=>{
      page=[0,page-1,page+1,Math.ceil(records.length/pageSize)-1][i]; render();
    });
    on(el.querySelector(".current-page"),"keydown",event=>{
      if (event.key==="Enter") { page=(parseInt(event.target.value,10)||1)-1; render(); }
    });
    return apply;
  }

  const sorted = values => Array.from(new Set(values.filter(Boolean))).sort();
  const graphIn = el => el?.matches(".js-plotly-plot") ? el : el?.querySelector(".js-plotly-plot");

  function bindProteome(org,run) {
    const table=run["protein-table"], apply=bindTable(org,"protein-table",table,"id",30);
    const search=byId("protein-search"), minimum=byId("protein-plddt-min");
    let view="evidence";
    const status=r=>view==="evidence"?r.status:r.computational_status;
    const selected=multiselect("protein-ann-filter",()=>sorted(table.records.map(status)),filter);
    function filter() {
      const q=lower(search?.value.trim()), min=Number(minimum?.value||0);
      const result=table.records.filter(r=>(!q || matches(r,q)) && (!selected.size || selected.has(status(r))) &&
        (r.raw_plddt==null || Math.fround(r.raw_plddt)>=Math.fround(min)));
      apply(view==="evidence"?result:result.map(row=>({...row,status:status(row)})));
      put("protein-count",count(result.length)+" proteins");
    }
    function switchTo(next) {
      view=next; selected.clear();
      const statusLabel=byId("protein-ann-filter")?.querySelector(".dash-dropdown-value");
      if(statusLabel)statusLabel.textContent="Status / evidence tier";
      const specs=run.perspectives[view];
      put("proteome-perspective-help",specs.help);
      const note=byId("proteome-source-note")?.querySelector(".proteome-note"); if(note)note.textContent=specs.note;
      for (const name of ["evidence","computational"]) byId("proteome-perspective-"+name+"-btn")?.classList.toggle("active",name===view);
      const box=Array.from(document.querySelectorAll("#proteome-stats .pm-stat-card")).find(x=>x.querySelector(".pm-stat-label")?.textContent==="Annotation Mix");
      if (box) {
        box.querySelectorAll(".proteome-summary-item").forEach((item,i)=>{
          [...item.children].forEach((child,j)=>{ child.textContent=specs.mix.rows[i][j]; });
        });
        const footer=box.querySelector(".proteome-summary-footer"); if(footer)footer.textContent=specs.mix.footer;
      }
      const charts=byId("proteome-charts")?.querySelectorAll(".js-plotly-plot");
      if (charts?.length>=3 && window.Plotly) {
        const groups=Object.keys(specs.colors).map(label=>[label,table.records.filter(r=>status(r)===label)]).filter(([,rs])=>rs.length);
        const pie=charts[0], lengths=charts[2];
        if(pie.data?.length) Plotly.restyle(pie,{labels:[groups.map(([k])=>k)],values:[groups.map(([,rs])=>rs.length)],
          "marker.colors":[groups.map(([k])=>specs.colors[k])]},[0]);
        if(lengths.data?.length) {
          const traces=groups.map(([k,rs])=>({...lengths.data[0],name:k,marker:{color:specs.colors[k]},
            x:rs.map(r=>r.length).filter(n=>n!=null && n<5000)}));
          Plotly.react(lengths,traces,lengths.layout);
        }
      }
      filter();
    }
    for (const name of ["evidence","computational"]) on(byId("proteome-perspective-"+name+"-btn"),"click",()=>switchTo(name));
    on(search,"input",filter); on(minimum,"input",filter);
    filter();
  }

  function rangeControl(id,update) {
    const box=byId(id), inputs=Array.from(box?.querySelectorAll("input[type=number]")||[]);
    if (inputs.length!==2) return () => [-Infinity,Infinity];
    const min=+inputs[0].min,max=+inputs[1].max,step=+inputs[0].step;
    const track=box.querySelector(".dash-slider-root");
    const handles=Array.from(box.querySelectorAll('[role="slider"]'));
    const values=()=>[inputs[0].value===""?min:+inputs[0].value,inputs[1].value===""?max:+inputs[1].value];
    function draw() {
      const pair=values();
      handles.forEach((h,i)=>{
        const pct=(pair[i]-min)/(max-min)*100;
        h.parentElement.style.left="calc("+pct+"% + "+(8-pct*0.16)+"px)";
        h.setAttribute("aria-valuenow",pair[i]); h.querySelector(".dash-slider-tooltip div").textContent=pair[i];
      });
      const bar=box.querySelector(".dash-slider-range");
      if (bar) {bar.style.left=(pair[0]-min)/(max-min)*100+"%"; bar.style.right=(max-pair[1])/(max-min)*100+"%";}
    }
    function assign(i,value) {
      const pair=values();
      const bounded=Math.min(i?max:pair[1],Math.max(i?pair[0]:min,value));
      inputs[i].value=String(Number((Math.round(bounded/step)*step).toFixed(6)));
      draw();
    }
    inputs.forEach((input,i)=>on(input,"change",()=>{assign(i,input.value===""?(i?max:min):Number(input.value)); update();}));
    handles.forEach((h,i)=>on(h,"keydown",e=>{
      if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key))return;
      e.preventDefault();
      const direction=["ArrowLeft","ArrowDown","PageDown"].includes(e.key)?-1:1;
      const increment=step*(e.shiftKey||e.key.startsWith("Page")?10:1);
      assign(i,e.key==="Home"?min:e.key==="End"?max:+inputs[i].value+direction*increment);update();
    }));
    const header=document.querySelector(".pm-header");
    const topClearance=()=>(header?.getBoundingClientRect().height||0)+12;
    for(const el of [box,track,...handles])el.style.scrollMarginBlockStart=topClearance()+"px";
    on(track,"focusin",e=>{
      const rect=e.target.getBoundingClientRect();
      if(rect.top<topClearance() && rect.bottom>0)window.scrollBy(0,rect.top-topClearance());
    });
    track.style.touchAction="none";
    let activePointer=null;
    on(track,"pointerdown",e=>{
      if(e.button!==0 || activePointer!==null)return;
      e.preventDefault();
      const pair=values(),rect=track.getBoundingClientRect();
      const val=event=>min+(max-min)*(event.clientX-rect.left-8)/Math.max(1,rect.width-16);
      const index=e.target.closest(".dash-slider-thumb-1")?0:e.target.closest(".dash-slider-thumb-2")?1:
        (Math.abs(val(e)-pair[0])<Math.abs(val(e)-pair[1])?0:1);
      activePointer=e.pointerId;
      track.setPointerCapture(e.pointerId);assign(index,val(e));
      function move(event){if(event.pointerId===activePointer)assign(index,val(event));}
      function end(event){
        if(event.pointerId!==activePointer)return;
        activePointer=null;
        track.removeEventListener("pointermove",move);
        for(const name of ["pointerup","pointercancel","lostpointercapture"])track.removeEventListener(name,end);
        if(track.hasPointerCapture(event.pointerId))track.releasePointerCapture(event.pointerId);
        if(event.type==="pointerup"){assign(index,val(event));update();}
        else{inputs.forEach((input,i)=>{input.value=String(pair[i]);});draw();}
      }
      track.addEventListener("pointermove",move);
      for(const name of ["pointerup","pointercancel","lostpointercapture"])track.addEventListener(name,end);
    });
    return values;
  }

  function bindPlotRoutes(org) {
    for (const plot of document.querySelectorAll(".js-plotly-plot")) {
      if (!plot.on || graphHandlers.get(plot)===org) continue;
      graphHandlers.set(plot,org);
      plot.on("plotly_click",async ev=>{
        const raw=ev?.points?.[0]?.customdata;
        const id=Array.isArray(raw)?raw[0]:raw;
        if (typeof id!=="string" || !await window.lookupNativeProtein(org,id) || !plot.isConnected) return;
        const target=route(org,id);
        if(ev.event?.metaKey||ev.event?.ctrlKey)window.open(target,"_blank","noopener");else location.hash=target;
      });
    }
  }

  async function unpackHitFile(path, json=false) {
    const response=await fetch(path);
    if(!response.ok) throw Error("Saved hit data could not be loaded.");
    // Static hosts may serve .gz as a binary file or set Content-Encoding: gzip.
    // In the latter case Fetch has already decompressed the body.
    const bytes=await response.arrayBuffer(), magic=new Uint8Array(bytes,0,Math.min(bytes.byteLength,2));
    const compressed=magic[0]===0x1f && magic[1]===0x8b;
    const stream=new Response(bytes);
    const file=compressed?new Response(stream.body.pipeThrough(new DecompressionStream("gzip"))):stream;
    return json ? file.json() : file.arrayBuffer();
  }

  async function allHitData(org, run) {
    if (!run.allHitDownload) {
      const base="data/"+encodeURIComponent(org)+"/all-hits";
      run.allHitDownload=Promise.all([unpackHitFile(base+"-meta.json.gz",true),unpackHitFile(base+".bin.gz")])
        .then(([meta,buffer])=>{
          const types={B:Uint8Array,H:Uint16Array,I:Uint32Array,f:Float32Array};
          const cols=Object.fromEntries(meta.columns.map(([key,type,start])=>[key,new types[type](buffer,start,run.allHits.count)]));
          const [names,classes,ecs]=meta.labels;
          const targets=meta.targets.map(([id,name,cl,ec])=>({
            target_id:id,target_name:names[name],raw_class:classes[cl],target_ec_number:ecs[ec],
            is_enzyme:Boolean(classes[cl]?.trim()||ecs[ec]?.trim()),
          }));
          const queries=meta.queries.map(([id,gene,status,plddt,n,rounded])=>({
            query_id:id,gene_name:gene,annotation_status:status,raw_plddt:plddt,plddt_mean:rounded,query_hit_count:n
          }));
          return {cols,targets,queries};
        }).catch(error=>{delete run.allHitDownload;throw error;});
    }
    return run.allHitDownload;
  }

  function bindHits(org,run) {
    const candidates=run["candidates-table"], hits=run["hits-table"];
    const applyCandidates=bindTable(org,"candidates-table",candidates,"protein_id",25);
    let store=null,colorByClass=true;
    function fieldFor(entry,key) {
      if(typeof entry!=="number") return entry[key];
      const c=store.cols;
      switch(key) {
        case "plot_tm": case "tm_score": return c.tm[entry];
        case "plot_seqid": case "sequence_identity": return c.seq[entry];
        case "novelty": return c.novelty[entry];
        case "query_rank": return c.rank[entry];
        case "same_class_count": return c.sameClass[entry];
        case "same_ec_count": return c.sameEC[entry];
        case "target_enzyme_class": {const cl=store.targets[c.t[entry]].raw_class;return colorByClass ? cl||"Unknown" : cl;}
        case "target_id": case "target_name": case "target_ec_number": case "raw_class": case "is_enzyme":
          return store.targets[c.t[entry]][key];
        default: return store.queries[c.q[entry]][key];
      }
    }
    const tableRow=entry=>typeof entry!=="number"?entry:Object.fromEntries(hits.columns.map(c=>[c.id,fieldFor(entry,c.id)]));
    const applyHits=bindTable(org,"hits-table",hits,"query_id",25,tableRow,fieldFor);
    let scope="all", mode="points", sizeByConfidence=false, guide=false, activeRows=[], selection=null;
    let resultMode="best",revision=0,drawQueue=Promise.resolve(),drawing=false;
    let zoom={}; const scatterBox=byId("scatter-plot");
    const plot=graphIn(scatterBox) || scatterBox?.querySelector("[data-dzs-plot]") || scatterBox;
    const nonEnzymes=byId("enzyme-view-options")?.querySelector("input");
    const classes=multiselect("candidates-enzyme-filter",()=>sorted(candidates.records.filter(inCandidateScope).map(r=>r.biocat_class_primary)),candidateFilter);
    const enzymes=multiselect("enzyme-filter",()=>run.hitEnzymeOptions,filter);
    const annotations=multiselect("annotation-filter",()=>run.hitAnnotationOptions,filter);
    const ranges=["tm-range","seqid-range","plddt-range"].map(id=>rangeControl(id,filter));
    function inCandidateScope(row) {
      return scope==="all" || row.scope_track==="biocat" || (scope==="enzymes" && row.scope_track==="enzyme_other");
    }
    function candidateFilter() {
      const filtered=candidates.records.filter(r=>inCandidateScope(r) && (!classes.size || classes.has(r.biocat_class_primary)));
      applyCandidates(filtered); put("candidates-count",count(filtered.length)+" candidates");
    }
    function updateList() {
      const rows=selection||zoom.x||zoom.y ? activeRows.filter(r=>(!selection || selection.has(fieldFor(r,"query_id"))) &&
        (!zoom.x || fieldFor(r,"plot_tm")>=zoom.x[0] && fieldFor(r,"plot_tm")<=zoom.x[1]) &&
        (!zoom.y || fieldFor(r,"plot_seqid")>=zoom.y[0] && fieldFor(r,"plot_seqid")<=zoom.y[1])) : activeRows;
      applyHits(rows);
      const label=(nonEnzymes?.checked?"":"enzyme-like ")+(resultMode==="all"?"hits":"best hits");
      put("hit-count",rows.length?count(rows.length)+" "+label+(selection?" in selection":zoom.x||zoom.y?" in current view":" shown"):"0 hits");
    }
    const palette=["#e85d26","#111318","#b8421a","#ffc107","#d1d5db","#4a4a4a"];
    const pointLimit=75000;

    function traces(rows) {
      const groups=new Map();
      let fitN=0,xSum=0,ySum=0,xxSum=0,xySum=0,minX=1,maxX=0;
      const x=mode==="density"?new Float32Array(rows.length):null;
      const y=mode==="density"?new Float32Array(rows.length):null;
      const hasClasses=colorByClass;
      const groupKey=r=>fieldFor(r,hasClasses?"raw_class":"annotation_status")||"Unknown";
      for(let i=0;i<rows.length;i++) {
        const r=rows[i],u=fieldFor(r,"plot_tm"),v=fieldFor(r,"plot_seqid");
        if(x){x[i]=u;y[i]=v;}
        else {
          const key=groupKey(r);
          if(!groups.has(key))groups.set(key,{count:0,seen:0,rows:[]});
          groups.get(key).count++;
        }
        if(guide && Number.isFinite(u) && Number.isFinite(v)){
          const logV=Math.log(Math.max(.0001,v));
          fitN++;xSum+=u;ySum+=logV;xxSum+=u*u;xySum+=u*logV;
          minX=Math.min(minX,u);maxX=Math.max(maxX,u);
        }
      }
      let result;
      if(x) {
        result=[{type:"histogram2dcontour",x,y,nbinsx:120,nbinsy:120,ncontours:18,
          contours:{coloring:"heatmap",showlines:false},line:{width:0},colorbar:{title:"Hits"},
          hovertemplate:"TM-score: %{x}<br>SeqID: %{y}<br>Hits: %{z}<extra></extra>",
          colorscale:[[0,"rgba(255,255,255,0)"],[.18,"rgba(255,244,239,.10)"],[.38,"rgba(255,213,192,.24)"],
            [.6,"rgba(255,145,96,.52)"],[.82,"rgba(232,93,38,.82)"],[1,"#b8421a"]]}];
      } else {
        const total=Math.min(rows.length,pointLimit);
        let assigned=0;
        for(const g of groups.values()){
          g.limit=Math.min(g.count,Math.max(1,Math.round(total*g.count/rows.length)));
          assigned+=g.limit;
        }
        // Adjust rounding on the largest class. All enzyme classes retain representation.
        if(assigned!==total && groups.size) [...groups.values()].sort((a,b)=>b.limit-a.limit)[0].limit+=total-assigned;
        let seed=42;
        const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
        for(const r of rows){
          const g=groups.get(groupKey(r));g.seen++;
          if(g.rows.length<g.limit)g.rows.push(r);
          else{const slot=Math.floor(random()*g.seen);if(slot<g.limit)g.rows[slot]=r;}
        }
        result=Array.from(groups,([name,g],i)=>({name,mode:"markers",type:"scattergl",
          x:g.rows.map(r=>fieldFor(r,"plot_tm")),y:g.rows.map(r=>fieldFor(r,"plot_seqid")),
          customdata:g.rows.map(r=>{
            let target=(fieldFor(r,"target_name")||"").trim();if(target.length>80)target=target.slice(0,80)+"…";
            return [fieldFor(r,"query_id"),fieldFor(r,"target_id"),target||"target name: —",fieldFor(r,"gene_name")||"gene: —",fieldFor(r,"plddt_mean")??0,fieldFor(r,"novelty")??0];
          }),
          marker:{color:palette[i%palette.length],opacity:.75,line:{width:.5,color:"white"},size:sizeByConfidence?g.rows.map(r=>Math.min(14,Math.max(3,3+11*(fieldFor(r,"plddt_mean")||0)/100))):6},
          hovertemplate:hasClasses?run.hitHover:run.hitHover.replace("Enzyme Class:","Annotation:")}));
      }
      if(guide && fitN>=8){
        const slope=(xySum-xSum*ySum/fitN)/(xxSum-xSum*xSum/fitN), intercept=(ySum-slope*xSum)/fitN;
        if(Number.isFinite(slope)){
          const xs=Array.from({length:160},(_,i)=>Math.max(0,minX)+(Math.min(1,maxX)-Math.max(0,minX))*i/159);
          result.push({type:"scatter",mode:"lines",name:"Exponential guide",x:xs,y:xs.map(u=>Math.min(1,Math.exp(intercept+slope*u))),
            line:{color:"#111318",width:2,dash:"dot"},showlegend:mode==="points",hovertemplate:"Exponential guide<extra></extra>"});
        }
      }
      return result;
    }

    async function filter() {
      const ticket=++revision;
      const limits=ranges.map(f=>f().map(Math.fround));
      const limited=limits.map(([lo,hi],i)=>lo>0||hi<(i===2?100:1));
      const within=(v,i)=>!limited[i] || (v!=null && Number.isFinite(v) && Math.fround(v)>=limits[i][0] && Math.fround(v)<=limits[i][1]);
      if(resultMode==="all"){
        if(!store){
          put("hit-count","Loading saved hits…");
          try { store=await allHitData(org,run); }
          catch(error){if(ticket===revision)put("hit-count","Could not load saved hits. Select All hits to retry.");return;}
          if(ticket!==revision || !plot?.isConnected) return;
        }
        const c=store.cols, n=c.q.length, kept=new Uint32Array(n);
        const validTarget=store.targets.map(t=>(nonEnzymes?.checked||t.is_enzyme)&&(!enzymes.size||enzymes.has(t.raw_class)));
        const validQuery=store.queries.map(q=>(!annotations.size||annotations.has(q.annotation_status))&&within(q.raw_plddt??0,2));
        const mask=scope==="enzymes"?1:scope==="biocat"?2:0;
        let count=0;
        for(let i=0;i<n;i++)if(validTarget[c.t[i]]&&validQuery[c.q[i]]&&(!mask||(c.flags[i]&mask))&&within(c.tm[i],0)&&within(c.seq[i],1))kept[count++]=i;
        activeRows=kept.subarray(0,count);
      } else {
        activeRows=hits.records.filter(r=>(scope==="all"||r[scope]) && (nonEnzymes?.checked||r.is_enzyme) &&
          (!enzymes.size||enzymes.has(r.raw_class))&&(!annotations.size||annotations.has(r.annotation_status))&&
          within(r.plot_tm,0)&&within(r.plot_seqid,1)&&within(r.raw_plddt??0,2));
      }
      colorByClass=activeRows.some(r=>Boolean(fieldFor(r,"raw_class")));
      selection=null;zoom={};updateList();
      if(plot && window.Plotly){
        // Coalesce rapid edits and keep an earlier Plotly redraw from replacing
        // newer filters while the full density distribution is being rendered.
        drawQueue=drawQueue.catch(()=>{}).then(async()=>{
          if(ticket!==revision || !plot.isConnected)return;
          drawing=true;
          try {
            const annotations=[...(run.hitLayout.annotations||[])];
            if(mode==="points" && activeRows.length>pointLimit)annotations.push({x:.01,y:1.03,xref:"paper",yref:"paper",xanchor:"left",yanchor:"bottom",showarrow:false,
              text:"Showing a "+count(pointLimit)+"-point sample of "+count(activeRows.length)+" hits to keep the plot responsive. Use Density for the full distribution.",font:{size:10}});
            if(!activeRows.length)annotations.push({x:.5,y:.5,xref:"paper",yref:"paper",showarrow:false,text:"No structure hits to display"});
            await Plotly.react(plot,traces(activeRows),{...run.hitLayout,annotations,uirevision:"hits-"+revision},{responsive:true,displayModeBar:true,scrollZoom:true});
          } finally {drawing=false;}
          if(ticket!==revision || !plot.isConnected)return;
          bindPlotRoutes(org);
          if(!plot.dataset.tableEvents){
            plot.dataset.tableEvents="1";
            plot.on("plotly_selected",ev=>{
              const queries=(ev?.points||[]).map(p=>p.customdata?.[0]).filter(Boolean);
              selection=queries.length?new Set(queries):null;updateList();
            });
            plot.on("plotly_deselect",()=>{selection=null;updateList();});
            plot.on("plotly_relayout",ev=>{
              if(drawing)return;
              for(const axis of ["x","y"]){
                if(ev[axis+"axis.autorange"])delete zoom[axis];
                if(ev[axis+"axis.range[0]"]!=null)zoom[axis]=[ev[axis+"axis.range[0]"],ev[axis+"axis.range[1]"]];
                if(Array.isArray(ev[axis+"axis.range"]))zoom[axis]=ev[axis+"axis.range"];
              }
              updateList();
            });
          }
        });
        await drawQueue;
      }
    }
    const toggle=(ids,onValue,value)=>ids.forEach((id,i)=>{
      const el=byId(id);if(!el)return;
      el.classList.toggle("active",onValue[i]===value);el.setAttribute("aria-pressed",onValue[i]===value);
    });
    for(const group of ["hits","candidates"]) for(const name of ["biocat","enzymes","all"]) {
      on(byId(group+"-scope-"+name+"-btn"),"click",()=>{
        scope=name;
        for(const g of ["hits","candidates"])for(const s of ["biocat","enzymes","all"])byId(g+"-scope-"+s+"-btn")?.classList.toggle("active",s===scope);
        ["stat-total-hits","stat-proteins","stat-targets","stat-median-tm","stat-novel"].forEach((id,i)=>put(id,run.hitStats[scope][i]));
        candidateFilter();filter();
      });
    }
    const controls=[
      ["hits-result",["best","all"],v=>{resultMode=v;}],
      ["hits-plot",["points","density"],v=>{mode=v;}],
      ["hits-guide",["off","on"],v=>{guide=v==="on";}],
      ["hits-size",["fixed","plddt"],v=>{sizeByConfidence=v==="plddt";}],
    ];
    for(const [prefix,values,set] of controls) {
      const ids=values.map(v=>prefix+"-"+v+"-btn");
      ids.forEach((id,i)=>on(byId(id),"click",()=>{set(values[i]);toggle(ids,values,values[i]);filter();}));
    }

    on(nonEnzymes,"change",filter);
    candidateFilter();return filter();
  }

  window.bindNativeTables=async org=>{
    if(listeners)listeners.abort();
    listeners=new AbortController(); const active=listeners;
    closeMenu();globalSearch(org);bindPlotRoutes(org);
    on(document,"pointerdown",event=>{if(menu && !menu.panel.contains(event.target) && !menu.button.contains(event.target))closeMenu();});
    on(document,"keydown",event=>{if(event.key==="Escape")closeMenu();});
    if (!byId("protein-table") && !byId("hits-table") && !byId("candidates-table")) return;
    const run=await load(org);
    if(active.signal.aborted) return;
    if(byId("protein-table"))bindProteome(org,run);
    if(byId("hits-table")||byId("candidates-table"))await bindHits(org,run);
  };
})();
