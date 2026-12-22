/* Activate the same controls on the exported native protein detail page. */
(() => {
  const esc = value => String(value ?? '');
  const snapshots = new Map();
  async function readJSON(path) {
    if (!snapshots.has(path)) {
      snapshots.set(path, fetch(path).then(response => {
        if (!response.ok) throw new Error('Missing saved evidence');
        return response.json();
      }).catch(error => {snapshots.delete(path); throw error}));
    }
    return snapshots.get(path);
  }
  function bindTable(table, selectPdb) {
    if (!table || table.dataset.bound) return;
    table.dataset.bound = 'yes';
    readJSON(table.dataset.profileTable).then(({rows, columns}) => {
      if (!table.isConnected) return;
      let page = 0, sorted = rows.slice(), sortId, ascending;
      const grid = document.createElement('table');
      grid.className = 'table table-sm table-hover';
      grid.style.cssText = 'font-size:12px;background:white;white-space:nowrap;font-family:DM Sans,sans-serif';
      const head = grid.createTHead().insertRow();
      const body = grid.createTBody();
      const previous = document.createElement('button'), next = document.createElement('button');
      const indicator = document.createElement('span');
      previous.textContent = 'Previous'; next.textContent = 'Next';
      for (const button of [previous,next]) button.className = 'btn btn-sm btn-outline-secondary';
      indicator.style.margin = '0 12px';
      const nav = document.createElement('div');
      nav.style.cssText = 'text-align:right;margin-bottom:8px;';
      nav.append(previous,indicator,next);
      const redraw = () => {
        body.replaceChildren();
        for (const row of sorted.slice(page*20,(page+1)*20)) {
          const tr = body.insertRow();
          tr.tabIndex = 0; tr.style.cursor = 'pointer';
          columns.forEach(column => {
            const td = tr.insertCell(), value = row[column.id];
            td.textContent = typeof value === 'number' && column.format ? value.toFixed(3) : esc(value);
            if (column.id === 'pdb_id' || (column.id === 'tm_score' && value >= 0.8)) {
              td.style.color = '#b8421a'; td.style.fontWeight = '700';
            }
          });
          tr.onclick = () => selectPdb(row.pdb_id);
          tr.onkeydown = e => {if (e.key === 'Enter') selectPdb(row.pdb_id)};
        }
        indicator.textContent = `${page+1} / ${Math.max(1,Math.ceil(rows.length/20))}`;
        previous.disabled = page === 0;
        next.disabled = (page+1)*20 >= rows.length;
      };
      for (const column of columns) {
        const th = document.createElement('th');
        const button = document.createElement('button');
        button.style.cssText = 'background:none;border:0;color:inherit;font:inherit;font-weight:bold';
        button.textContent = column.name;
        button.onclick = () => {
          ascending = sortId === column.id ? !ascending : column.type !== 'numeric';
          sortId = column.id; page = 0;
          sorted.sort((a,b) => {
            const x = a[sortId], y = b[sortId];
            const diff = column.type === 'numeric' ? x-y : esc(x).localeCompare(esc(y),undefined,{numeric:true});
            return ascending ? diff : -diff;
          });
          redraw();
        };
        th.append(button); head.append(th);
      }
      previous.onclick = () => {page--; redraw()};
      next.onclick = () => {page++; redraw()};
      table.replaceChildren(grid,nav); redraw();
    }).catch(() => {table.textContent = 'The saved hit table could not be loaded.'});
  }
  window.bindNativeProfile = function bindNativeProfile(container) {
    const profile = container.matches?.('.native-profile') ? container : container.querySelector('.native-profile');
    if (!profile || profile.dataset.bound) return;
    profile.dataset.bound = 'yes';
    const q = selector => profile.querySelector(selector);
    const meta = JSON.parse(q('[data-profile-meta]').textContent);
    const sections = () => Array.from(profile.querySelectorAll(':scope > [data-profile-part]'));
    const initial = sections().map(part => part.innerHTML);
    let mode = 'strict', uncertainty = false, activeOverlay = null, generation = 0, currentSite = 0;
    const note = message => {
      const area = q('#detail-topref-note');
      if (area) {area.textContent = message; area.setAttribute('role','status')}
    };
    const frame = () => q('#structure-viewer-area iframe');
    const singleSource = () => `${meta.base}/${uncertainty?'uncertainty':'main-'+mode+(currentSite ? '-'+currentSite:'')}.html`;
    const redrawViewer = () => {
      const viewer = frame();
      if (!viewer) return;
      const src = activeOverlay ? meta.overlay.src + (uncertainty?'?plddt=1':'') : singleSource();
      if (viewer.getAttribute('src') !== src) viewer.setAttribute('src',src);
      const label = q('#overlay-uncertainty-label'), icon = q('#overlay-uncertainty-icon'), box = q('#overlay-uncertainty-panel');
      if (label) label.textContent = uncertainty ? 'Hide Query Uncertainty' : 'Show Query Uncertainty';
      if (icon) icon.textContent = uncertainty ? 'expand_less':'expand_more';
      if (box) box.style.display = uncertainty ? 'block' : 'none';
      const clear = q('#clear-selection-btn');
      if (clear) clear.style.display = activeOverlay ? 'block' : 'none';
      const legend = q('#compare-legend');
      if (legend) {
        legend.textContent = activeOverlay ? `${meta.accession}  ·  ${meta.overlay.target}  ·  TM-score ${meta.overlay.tm}` : '';
        legend.style.cssText = activeOverlay ? 'padding:6px 10px;background:#191c1d;color:white;font-size:12px' : '';
      }
    };
    function selectPdb(pdb) {
      if (meta.overlay && pdb === meta.overlay.target) {
        activeOverlay = pdb; note('');
      } else {
        activeOverlay = null;
        note(`The ${pdb} comparison is outside this demonstration preview. `);
        if (meta.overlay) {
          const open = document.createElement('button');
          open.className = 'btn btn-link btn-sm';
          open.textContent = 'Open saved '+meta.overlay.target+' overlay';
          open.onclick = () => selectPdb(meta.overlay.target);
          q('#detail-topref-note')?.append(open);
        }
      }
      redrawViewer();
    }
    const setControls = () => {
      for (const [id,tip] of Object.entries(meta.tips)) {
        const button = profile.querySelector('#'+CSS.escape(id));
        if (button) button.title = tip;
      }
      for (const input of profile.querySelectorAll('[name=motif-confidence]')) {
        input.checked = input.value === mode;
        input.parentElement.classList.toggle('active',input.checked);
        input.disabled = input.value !== 'strict' && !meta.modes.includes(input.value);
        input.parentElement.classList.toggle('disabled',input.disabled);
      }
      bindTable(q('[data-profile-table]'),selectPdb);
    };
    async function changeMode(nextMode) {
      const ticket = ++generation;
      const patch = nextMode === 'strict' ? initial.map(() => null) : await readJSON(meta.base+'/'+nextMode+'.json');
      if (ticket !== generation || !profile.isConnected) return;
      mode = nextMode; currentSite = 0; uncertainty = false; activeOverlay = null;
      const oldParts = sections();
      patch.forEach((part,i) => {
        let element = oldParts[i];
        if (!element) {
          element = document.createElement('div');
          element.dataset.profilePart=''; element.style.display='contents';
          profile.append(element);
        }
        const html = part ?? initial[i];
        if (element.dataset.profileVersion !== (part===null ? 'initial' : mode)) {
          element.innerHTML = html;
          element.dataset.profileVersion = part===null ? 'initial' : mode;
        }
      });
      oldParts.slice(patch.length).forEach(el=>el.remove());
      setControls(); redrawViewer();
      // Native hit-distribution graph may share a changed parent section.
      for (const plot of profile.querySelectorAll('[data-dzs-plot]:not(.js-plotly-plot)')) {
        if (window.Plotly) {
          const figure = await readJSON(plot.dataset.dzsPlot);
          if (plot.isConnected) await Plotly.newPlot(plot,figure.data,figure.layout,{responsive:true,...figure.config});
        }
      }
    }
    async function selectMotif(card) {
      const index = Number(card.dataset.index);
      if (index === currentSite) return;
      const ticket = ++generation;
      const patch = await readJSON(meta.base+'/site-'+mode+'-'+index+'.json');
      if (ticket !== generation || !profile.isConnected) return;
      const part = sections()[patch.part];
      part.innerHTML = patch.html;
      part.dataset.profileVersion = 'site-'+mode+'-'+index;
      if (patch.sequence) {
        const seq = sections()[patch.sequence.part];
        seq.innerHTML = patch.sequence.html;
        seq.dataset.profileVersion='site-'+mode+'-'+index;
      }
      currentSite = index; activeOverlay = null; uncertainty = false;
      setControls(); redrawViewer();
    }
    sections().forEach(el=>el.dataset.profileVersion='initial');
    profile.addEventListener('change', event=>{
      if (event.target.name === 'motif-confidence') changeMode(event.target.value).catch(()=>note('This saved motif view could not be loaded.'));
    });
    function onActivate(event) {
      if (event.type === 'keydown' && !['Enter',' '].includes(event.key)) return;
      const target = event.target;
      const card = target.closest('[data-profile-action]');
      if (target.closest('a')) return;
      if (target.closest('#overlay-uncertainty-toggle')) {
        if(event.type==='keydown') return;
        uncertainty = !uncertainty; redrawViewer(); return;
      }
      if (target.closest('#clear-overlay-btn, #clear-selection-btn')) {
        if(event.type==='keydown') return;
        activeOverlay = null; note(''); redrawViewer(); return;
      }
      if (!card) return;
      if (event.type==='keydown') event.preventDefault();
      if (card.dataset.profileAction === 'hit-card') {
        const pdb = card.textContent.match(/PDB:\s*([a-z\d]{4})/i)?.[1];
        if (pdb) selectPdb(pdb);
      } else if (card.dataset.profileAction === 'folddisco-hit-card') {
        selectMotif(card).catch(()=>note('This saved motif view could not be loaded.'));
      }
    }
    profile.addEventListener('click',onActivate);
    profile.addEventListener('keydown',onActivate);
    setControls();
  };
})();
