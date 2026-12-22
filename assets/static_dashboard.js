'use strict';
// Native page fragments, Plotly specifications and example coordinates are all same-origin files.
const content = document.getElementById('static-content');
const nav = document.getElementById('pm-header-nav');
const routes = new Set(['dashboard','proteome','hits','discovery','motif-library','analysis','settings','protein']);
const manifest = fetch('manifest.json').then(r=>r.json());
const memo = new Map();
let generation = 0;
let currentRun = 'cre';

function load(url, format='text') {
    if (!memo.has(url)) memo.set(url, fetch(url).then(r => {
        if (!r.ok) throw Error('Unable to open '+url);
        return r[format]();
    }).catch(e=>{ memo.delete(url); throw e; }));
    return memo.get(url);
}

function pathFor(org, page, id) {
    return '#/'+org+'/'+page+(id?'/'+encodeURIComponent(id):'');
}

function unpack(fragment) {
    const template=document.createElement('template');
    template.innerHTML=fragment;
    return template.content;
}

function localLinks(root, org) {
    for (const a of root.querySelectorAll('a[href^="/"]')) {
        const href=a.getAttribute('href');
        if (href.startsWith('//')) continue;
        const [path,id]=href.slice(1).split(/[/?]/);
        if (routes.has(path)||!path) a.href=pathFor(org,path||'dashboard',id);
        else {a.removeAttribute('href');a.title='Available in the installed dashboard';}
    }
}

async function plot(root, org) {
    const pending=[...root.querySelectorAll('[data-dzs-plot]')];
    await Promise.all(pending.map(async el=>{
        if (el.dataset.initialized) return;
        el.dataset.initialized='true';
        const fig=await load(el.dataset.dzsPlot,'json');
        if(!el.isConnected) return;
        // Plotly mutates its input when the user zooms. Keep the saved specification intact.
        const spec=structuredClone(fig);
        const options={responsive:true,displaylogo:false,...spec.config};
        await Plotly.newPlot(el,spec.data,spec.layout,options);
        if(!el.closest('#hits-scatter') && !document.getElementById('hits-table')) {
            el.on('plotly_click',event=>{
                const datum=event.points?.[0];
                const values=[datum?.customdata,datum?.text].flat(Infinity);
                const id=values.find(s=>typeof s==='string' && /^(?:[A-Z][0-9][A-Z0-9]{4,8})$/.test(s));
                if(id)location.hash=pathFor(org,'protein',id);
            });
        }
    }));
}

const tableUpdaters = new WeakMap();
window.setNativeTableRows = function(el, rows) {
    const update = tableUpdaters.get(el);
    if (!update) return false;
    update(rows);
    return true;
};

function nativeTable(el, org, source) {
    const tmpl=el.querySelector('tr:has(td[data-dash-column])');
    if(!tmpl)return;
    const template=tmpl.cloneNode(true), body=tmpl.parentElement, records=source.rows.slice();
    const size=source.size; let page=0, direction=1, sortKey='';
    function draw() {
        const pages=Math.max(1,Math.ceil(records.length/size));
        page=Math.max(0,Math.min(page,pages-1));
        body.querySelectorAll('tr:has(td[data-dash-column])').forEach(n=>n.remove());
        records.slice(page*size,(page+1)*size).forEach(row=>{
            const tr=template.cloneNode(true), id=row.protein_id||row.query_id||row.accession||row.id;
            for(const td of tr.querySelectorAll('[data-dash-column]')) {
                const key=td.dataset.dashColumn, val=row[key];
                const digits={plddt:1,rmsd:2,folddisco_confidence:2,best_tm:3}[key];
                const display=typeof val==='number' && digits!==undefined ? val.toFixed(digits) : val;
                (td.querySelector('.dash-cell-value')||td).textContent=display??'';
            }
            if(id){tr.tabIndex=0;tr.style.cursor='pointer';tr.onclick=()=>location.hash=pathFor(org,'protein',id);tr.onkeydown=e=>{if(e.key==='Enter')tr.click()};}
            body.append(tr);
        });
        const btn=(name)=>el.querySelector('button.'+name);
        for(const [name,disable,action] of [['first-page',page===0,()=>0],['previous-page',page===0,()=>page-1],['next-page',page===pages-1,()=>page+1],['last-page',page===pages-1,()=>pages-1]]){
            const b=btn(name);if(b){b.disabled=disable;b.onclick=()=>{page=action();draw()};}
        }
        const input=el.querySelector('.current-page');if(input){input.value=page+1;input.onchange=()=>{page=Number(input.value)-1;draw()};}
        const total=el.querySelector('.page-number .last-page');if(total)total.textContent=pages;
    }
    function sortRows(){
        if(sortKey) records.sort((a,b)=>String(a[sortKey]??'').localeCompare(String(b[sortKey]??''),undefined,{numeric:true})*direction);
    }
    tableUpdaters.set(el, rows=>{
        records.length=0;
        for(const row of rows) records.push(row);
        sortRows();page=0;draw();
    });
    for(const header of el.querySelectorAll('th[data-dash-column]'))header.onclick=()=>{
        const key=header.dataset.dashColumn;direction=key===sortKey?-direction:1;sortKey=key;
        sortRows();
        page=0;draw();
    };
    draw();
}
async function enhance(root,org) {
    // Dash briefly overlays loaded charts with a spinner after their data arrives.
    for(const panel of root.querySelectorAll('[style*="visibility: hidden"]')){
        const overlay=panel.nextElementSibling;
        if(overlay?.querySelector('.dash-spinner')){overlay.remove();panel.style.removeProperty('visibility');}
    }
    localLinks(root,org);
    const tables=[...root.querySelectorAll('[data-static-table]')];
    await Promise.all(tables.map(async el=>nativeTable(el,org,await load(el.dataset.staticTable,'json'))));
    await plot(root,org);
}

window.loadNativeSection=async function(details,org=currentRun) {
    if(details._staticLoad)return details._staticLoad;
    if(!details.dataset.staticSection)return;
    details._staticLoad=(async()=>{
        const copy=unpack(await load(details.dataset.staticSection)).firstElementChild;
        for(const child of [...copy.children])if(child.tagName!=='SUMMARY')details.append(child);
        await enhance(details,org);
        if(details.isConnected)details.dispatchEvent(new CustomEvent('native-section-ready',{bubbles:true}));
    })();
    return details._staticLoad;
};

function disable(control, message='Available in the installed dashboard') {
    control.title=message; control.setAttribute('aria-disabled','true');
    if ('disabled' in control)control.disabled=true;
    else control.inert=true;
}

function savedPageControls(root, key) {
    if(key==='dashboard') {
        root.querySelectorAll('button,input,textarea,[role=slider]').forEach(el=>disable(el));
    }
    if(key==='motif-library') root.querySelectorAll('[id^="custom-"]').forEach(el=>{if(el.matches('input,button'))disable(el);});
}

function organismSelector(root,org,run,runs){
    const original=root.querySelector('#run-selector');if(!original)return;
    const select=document.createElement('select');select.id='run-selector';
    select.className='form-select';select.ariaLabel='Select organism';
    select.style.cssText='width:min(500px,100%);font-size:.85rem;min-width:0;';
    for(const [key,r] of Object.entries(runs)) select.add(new Option(r.name,key,false,key===org));
    select.onchange=()=>{location.hash=pathFor(select.value,'dashboard')};
    const wrapper=original.closest('.dash-dropdown-wrapper')||original;
    const row=wrapper.parentElement;row.classList.add('demo-organism-row');
    wrapper.replaceWith(select);
    const example=document.createElement('a');example.className='pm-btn pm-btn-outline';
    example.textContent='Open example protein';example.href=pathFor(org,'protein',run.example);
    row.append(example);
}

function notice(title,message) {
    const div=document.createElement('div');div.className='alert alert-info';
    const h=document.createElement('h5');h.className='alert-heading';h.textContent=title;
    const p=document.createElement('p');p.textContent=message;
    div.append(h,p);return div;
}

async function render(){
    const revision=++generation;
    const runs=await manifest;
    const [orgKey,section,part]=location.hash.slice(1).replace(/^\//,'').split('/');
    const org=runs[orgKey]?orgKey:'cre', key=routes.has(section)?section:'dashboard';
    currentRun=org;
    const run=runs[org], id=part?decodeURIComponent(part):'';
    const main=document.createElement('div');
    if(key==='settings'){
        main.append(notice('Settings','This demonstration uses saved runs. Open the installed dashboard to configure or run a pipeline.'));
    } else if(key==='protein'){
        if(run.examples.includes(id)){
            main.append(unpack(await load('data/'+org+'/protein/'+id+'.html')));
        }else{
            const protein=await window.lookupNativeProtein(org,id);
            const h=document.createElement('h3');h.textContent=id;
            const p=document.createElement('p');p.textContent=[protein?.protein_name,protein?.length?protein.length+' residues':''].filter(Boolean).join(' · ');
            const n=notice('Demonstration preview',protein?'This protein is included in the run figures. Detailed evidence and 3D structures are available for 100 example proteins per organism.':'This accession is outside the selected demonstration run.');
            const a=document.createElement('a');a.textContent='Open an example protein ('+run.example+')';a.href=pathFor(org,'protein',run.example);n.append(a);main.append(h,p,n);
        }
    }else {
        const file=key==='discovery' && window.nativeScopePage?window.nativeScopePage(org,id):'data/'+org+'/'+key+'.html';
        main.append(unpack(await load(file)));
    }
    if(revision!==generation)return;
    for(const graph of content.querySelectorAll('.js-plotly-plot'))Plotly.purge(graph);
    content.replaceChildren(main);
    document.querySelector('.pm-run-context-main').textContent=run.name;
    for(const a of nav.querySelectorAll('a')){
        const section=a.dataset.page||a.getAttribute('href').slice(1)||'dashboard';
        a.dataset.page=section;a.href=pathFor(org,section);
        a.classList.toggle('active',key===section);
    }
    document.title=(key==='protein'?id:nav.querySelector('.active')?.textContent||'Dashboard')+' · DarkzymeScope';
    savedPageControls(main,key);
    if(key==='discovery')window.bindNativeScopes(main,org);
    if(key==='dashboard')organismSelector(main,org,run,runs);
    main.querySelectorAll('details[data-static-section]').forEach(d=>d.ontoggle=()=>{if(d.open)window.loadNativeSection(d,org);});
    if(key==='protein' && run.examples.includes(id))window.bindNativeProfile(main);
    window.scrollTo(0,0);
    await enhance(main,org);
    if(revision!==generation)return;
    await window.bindNativeTables(org);
    if(key==='motif-library')await window.bindNativeMotifs(main,org,id);
    if(key==='analysis')await window.bindAnalysisFilters(main,org);
    if(key==='discovery')await window.bindDiscoveryFilters(main,org,id||'review');
    if(revision!==generation)return;
    content.dataset.ready=location.hash||'dashboard';
}
function navigate(){
    delete content.dataset.ready;
    render().catch(e=>{console.error(e);content.replaceChildren(notice('Unable to load this view',e.message));});
}
for(const id of ['glog-bar-clickable','glog-toggle-button']) document.getElementById(id).onclick=()=>{const log=document.getElementById('glog-content');log.style.display=log.style.display==='none'?'block':'none';};
window.addEventListener('hashchange',navigate);
navigate();
