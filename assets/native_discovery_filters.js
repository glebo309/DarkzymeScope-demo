/* Apply the native motif-hit search, evidence and scatter filters to the saved runs. */
(() => {
    const memo = new Map(), selections = new Map();
    const rank = {strict: 0, review: 1, explore: 2, exploratory: 2};
    const tierLabel = {strict: 'Strict', review: 'Review', explore: 'Exploratory'};
    const textKeys = ['protein_id','protein_name','gene_name','motif_id','search_mapped_family',
        'search_catalog_family','search_catalog_name','search_hit_name'];

    function unpack(columns) {
        const first = Object.values(columns)[0], rows = Array.from({length:(first.codes || first).length}, () => ({}));
        for (const [key, data] of Object.entries(columns)) {
            if (data.codes) data.codes.forEach((index, i) => rows[i][key] = data.labels[index] ?? null);
            else data.forEach((value, i) => rows[i][key] = value);
        }
        return rows;
    }

    function dataset(org, search) {
        const url = `data/${org}/discovery-${search ? 'search' : 'filters'}.json`;
        if (!memo.has(url)) memo.set(url, fetch(url).then(async response => {
            if (!response.ok) throw Error('Unable to load the saved motif hits.');
            const value = await response.json();
            return search ? unpack(value) : {...value, rows:unpack(value.columns), columns:undefined};
        }).catch(error => { memo.delete(url); throw error; }));
        return memo.get(url);
    }

    function searchNative(rows, term) {
        // DuckDB applies SQL LIKE before ranking, allowing a lower-ranked motif
        // to become the displayed match. Underscore and percent are LIKE wildcards.
        const pattern = term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/%/g,'.*').replace(/_/g,'.');
        const regex = new RegExp(pattern, 'iu'), seen = new Set(), result = [];
        for (const row of rows) {
            const key = row.search_group+'\u0000'+row.protein_id;
            if (seen.has(key) || !textKeys.some(k => regex.test(row[k] || ''))) continue;
            seen.add(key); result.push(row);
        }
        return result;
    }
    const unique = (rows,key) => [...new Set(rows.map(row=>row[key]).filter(x=>x!=null && x!==''))].sort();
    const tierOf = row => (row.quality_tier || 'review').toLowerCase().replace('exploratory','explore');
    function badgeCounts(el, rows, last) {
        if (!el) return;
        const counts=[rows.length,...['strict','review','explore'].map(q=>rows.filter(row=>tierOf(row)===q).length),last];
        counts.forEach((value,i)=>{ const field=el.children[i]?.firstElementChild; if(field)field.textContent=value; });
    }

    function multiselect(button, values, selected, changed) {
        button.disabled=false;
        button.removeAttribute('aria-disabled');
        button.removeAttribute('title');
        const label=button.querySelector('.dash-dropdown-value');
        const initial=label.textContent;
        const refresh=()=>{ label.textContent=selected.size ? [...selected].join(', ') : initial; };
        refresh();
        const menu=document.createElement('div');
        menu.popover='auto';
        menu.style.cssText='margin:0;padding:8px 12px;border:1px solid #d5d1cb;border-radius:4px;max-height:45vh;overflow:auto;background:white';
        button.after(menu);
        button.onclick=()=>{
            if(menu.matches(':popover-open')) {menu.hidePopover();return;}
            menu.replaceChildren();
            for(const option of values()) {
                const line=document.createElement('label'), check=document.createElement('input');
                line.style.cssText='display:block;white-space:nowrap;cursor:pointer';
                check.type='checkbox'; check.checked=selected.has(option);
                check.onchange=()=>{
                    if(check.checked)selected.add(option);else selected.delete(option);
                    refresh(); changed();
                };
                line.append(check,document.createTextNode(' '+option)); menu.append(line);
            }
            const rect=button.getBoundingClientRect();
            Object.assign(menu.style,{left:rect.left+'px',top:rect.bottom+'px',minWidth:rect.width+'px'});
            menu.showPopover();
        };
        menu.ontoggle=()=>button.setAttribute('aria-expanded',String(menu.matches(':popover-open')));
    }

    const combinedHover='<b>%{customdata[0]}</b><br>%{customdata[1]}<br>Class: %{customdata[2]}<br>Motif: %{customdata[3]}<br>Motif ID: %{customdata[4]}<br>Scope: %{customdata[5]}<br>RMSD: %{x:.2f} Å · IDF: %{y:.2f}<extra></extra>';
    const classHover='<b>%{customdata[0]}</b><br>%{customdata[1]}<br>Motif: %{customdata[2]}<br>Motif ID: %{customdata[3]}<br>Library: %{customdata[4]}<br>Scope: %{customdata[5]}<br>RMSD: %{x:.2f} Å · IDF: %{y:.2f}<extra></extra>';

    function traces(rows, combined, config) {
        const groups=new Map();
        for(const row of rows) {
            const key=combined ? row.enzyme_class : tierOf(row);
            if(!groups.has(key))groups.set(key,[]);
            groups.get(key).push(row);
        }
        const order=combined ? [...groups.keys()].sort() : ['strict','review','explore'].filter(k=>groups.has(k));
        return order.map(key=>{
            const group=groups.get(key);
            const marker={color:combined?config.colors[key]:config.tiers[key],size:7,
                opacity:combined?0.80:0.85,line:{width:0.5,color:'white'}};
            if(!combined)marker.symbol={strict:'circle',review:'diamond',explore:'square'}[key];
            return {type:combined?'scattergl':'scatter',mode:'markers',name:combined?key:tierLabel[key],marker,
                x:group.map(r=>r.rmsd),y:group.map(r=>r.folddisco_confidence),
                customdata:group.map(r=>combined?[r.protein_id,r.protein_name,r.enzyme_class,r.motif_family,r.motif_id,tierLabel[tierOf(r)]]
                    :[r.protein_id,r.protein_name,r.motif_family,r.motif_id,r.source_library_label,tierLabel[tierOf(r)]]),
                hovertemplate:combined?combinedHover:classHover};
        });
    }

    function tableRows(rows) {
        return rows.map(r=>({...r,id:r.protein_id,rmsd:r.table_rmsd,folddisco_confidence:r.table_idf,
            quality_tier:tierLabel[tierOf(r)]}));
    }

    window.bindDiscoveryFilters=async function(main,org,scope) {
        const search=main.querySelector('#catalytic-search');
        if(!search)return;
        scope=Object.hasOwn(rank,scope)?scope:'review';
        if(!selections.has(org))selections.set(org,{classes:new Set(),libraries:new Set(),term:''});
        const state=selections.get(org), config=await dataset(org,false);
        if(!main.isConnected)return;
        const normal=config.rows.filter(r=>rank[tierOf(r)]<=rank[scope]);
        const sections=[...main.querySelectorAll('#catalytic-sections details')];
        const combined=main.querySelector('#catalytic-combined-scatter'), graph=combined.querySelector('[data-dzs-plot]');
        const runCount=main.querySelector('#catalytic-run-context > div').children[1];
        const empty=document.createElement('div');
        empty.textContent='No candidates found across any enzyme class.';
        empty.style.cssText='color:#55524d;padding:16px;font-size:.85rem';
        empty.hidden=true;
        combined.after(empty);
        let candidates=normal, revision=0;
        const sectionName=el=>JSON.parse(el.querySelector('summary').id).class;
        const classRows=new Map();
        const helpers=new WeakMap();

        async function drawSection(section) {
            const el=section.querySelector('[data-static-table]'), plot=section.querySelector('[data-dzs-plot]');
            if(!el || !plot || !plot.data)return;
            const rows=classRows.get(sectionName(section)) || [];
            const inner=el.closest('[id*="catalytic-class-body"]').firstElementChild;
            badgeCounts(inner.firstElementChild, rows, unique(rows,'motif_family').length);
            const provenance=[...inner.children].find(div=>div.textContent.startsWith('sourceProvenance:'));
            if(provenance)provenance.lastElementChild.textContent=unique(rows,'source_library_label').filter(x=>x!=='Unknown motif set').join(' · ');
            let controller=helpers.get(section);
            if(!controller) {
                const count=inner.querySelector('[id*="class-table-count"]');
                controller={records:[],x:null,y:null,render:()=>{
                    const visible=controller.records.filter(row=>
                        (!controller.x || (row.rmsd!=null && row.rmsd>=controller.x[0] && row.rmsd<=controller.x[1])) &&
                        (!controller.y || (row.folddisco_confidence!=null && row.folddisco_confidence>=controller.y[0] && row.folddisco_confidence<=controller.y[1])));
                    window.setNativeTableRows(el,visible);
                    const n=controller.records.length, noun=n===1?'candidate':'candidates';
                    count.textContent=controller.x || controller.y ? `Showing ${visible.length} of ${n} ${noun} in current view`:
                        `Showing all ${n} ${noun} — zoom the plot to filter the table`;
                }};
                plot.on('plotly_relayout',event=>{
                    for(const axis of ['x','y']) {
                        if(event[axis+'axis.autorange'])controller[axis]=null;
                        const values=event[axis+'axis.range'] || [event[axis+'axis.range[0]'],event[axis+'axis.range[1]']];
                        if(values.every(Number.isFinite))controller[axis]=values.slice().sort((a,b)=>a-b);
                    }
                    controller.render();
                });
                helpers.set(section,controller);
            }
            controller.records=tableRows(rows);controller.x=null;controller.y=null;controller.render();
            await Plotly.react(plot,traces(rows,false,config),{...plot.layout,xaxis:{...plot.layout.xaxis,autorange:true},yaxis:{...plot.layout.yaxis,autorange:true}},{responsive:true,scrollZoom:true,displaylogo:false});
        }

        async function update() {
            const tick=++revision, term=state.term.trim();
            const matches=term ? searchNative(await dataset(org,true),term).filter(r=>rank[tierOf(r)]<=rank[scope]) : normal;
            if(!main.isConnected || revision!==tick)return;
            candidates=matches;classRows.clear();
            for(const row of matches) {
                if(!classRows.has(row.enzyme_class))classRows.set(row.enzyme_class,[]);
                classRows.get(row.enzyme_class).push(row);
            }
            combined.hidden=matches.length===0; empty.hidden=matches.length!==0;
            const filtered=matches.filter(r=>(!state.classes.size || state.classes.has(r.enzyme_class)) &&
                (!state.libraries.size || state.libraries.has(r.source_library_label)));
            runCount.textContent=` · ${matches.length.toLocaleString('en-US')} proteins with catalytic-site matches`;
            badgeCounts(combined.firstElementChild.firstElementChild.children[1],filtered,unique(filtered,'enzyme_class').length);
            const jobs=[];
            if(graph)jobs.push(Plotly.react(graph,traces(filtered,true,config),graph.layout,{responsive:true,scrollZoom:true,displaylogo:false}));
            for(const section of sections) {
                const cls=sectionName(section), rows=classRows.get(cls) || [];
                const strip=section.querySelector('summary > div').children;
                const rmsds=rows.map(r=>r.rmsd).filter(x=>x!=null);
                const mean=rmsds.length ? (rmsds.reduce((a,b)=>a+b,0)/rmsds.length).toFixed(2) : '—';
                const conv=rows.filter(r=>r.hit_type==='convergent').length;
                strip[1].lastElementChild.textContent=`${rows.length} candidate${rows.length===1?'':'s'} · ${conv} convergent · mean RMSD ${mean} Å`;
                const dots=strip[2].firstElementChild;
                dots.replaceChildren(...rmsds.slice(0,20).map(v=>{const dot=document.createElement('span');dot.style.cssText=`position:absolute;top:50%;left:${Math.max(2,Math.min(98,v*100))}%;transform:translate(-50%,-50%);width:6px;height:6px;border-radius:50%;background:${config.colors[cls]};opacity:.8`;return dot;}));
                if(!section.dataset.staticSection && rows.length) section.dataset.staticSection=config.sections[cls];
                if(section.open) jobs.push(window.loadNativeSection(section,org).then(()=>drawSection(section)));
            }
            await Promise.all(jobs);
            if(tick===revision && main.isConnected) main.dataset.discoveryCount=String(filtered.length);
        }
        for(const section of sections) {
            section.ontoggle=async()=>{if(section.open){await window.loadNativeSection(section,org);await drawSection(section);}};
        }
        const classButton=main.querySelector('#catalytic-class-filter'), libraryButton=main.querySelector('#catalytic-library-filter');
        multiselect(classButton,()=>unique(candidates,'enzyme_class'),state.classes,update);
        multiselect(libraryButton,()=>unique(normal,'source_library_label'),state.libraries,update);
        search.disabled=false;search.removeAttribute('aria-disabled');search.removeAttribute('title');
        search.value=state.term;let timer;
        search.oninput=()=>{state.term=search.value;delete main.dataset.discoveryCount; clearTimeout(timer);timer=setTimeout(update,120);};
        await update();
    };
})();
