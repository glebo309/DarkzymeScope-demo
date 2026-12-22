/* Read the exported native motif cards and filter their underlying catalog records. */
(() => {
    const catalogs = new Map();

    async function getCatalog(org) {
        if (!catalogs.has(org)) {
            catalogs.set(org, fetch(`data/${org}/motif-index.json`).then(response => {
                if (!response.ok) throw Error('Unable to load the motif catalog.');
                return response.json();
            }).catch(error => { catalogs.delete(org); throw error; }));
        }
        return catalogs.get(org);
    }

    const motifLinks = node => [...node.querySelectorAll('a[href*="/motif-library/"]')];
    const idOf = link => decodeURIComponent(link.getAttribute('href').split('/').pop());
    const cardOf = link => link.parentElement.parentElement;

    async function detail(container, org, id, row) {
        const back = document.createElement('a');
        back.href = `#/${org}/motif-library`;
        back.className = 'pm-btn pm-btn-outline';
        back.textContent = 'Back to motif library';
        const head = document.createElement('div');
        head.className = 'pm-page-header pm-border-l-primary';
        const title = document.createElement('h2');
        title.textContent = row?.name || id;
        head.append(title);
        const note = document.createElement('p');
        note.className = 'pm-page-subtitle';
        note.textContent = row ? 'Demonstration preview. This is the saved motif card. Structure verification and scans are available in the installed dashboard.' : 'This motif is outside the saved library for this run.';
        head.append(note, back);
        if (!row) { container.replaceChildren(head); return; }
        const url = `data/${org}/motif-library-section-${row.section}.html`;
        const response = await fetch(url);
        if (!response.ok) throw Error('Unable to open the saved motif section.');
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const link = motifLinks(doc).find(item => idOf(item) === id);
        if (!link) throw Error('Saved motif card unavailable.');
        const family = cardOf(link).parentElement.parentElement;
        for (const other of motifLinks(family)) {
            if (other === link) other.remove();
            else cardOf(other).remove();
        }
        for (const button of family.querySelectorAll('button')) {
            button.disabled = true;
            button.title = 'Available in the installed dashboard';
        }
        container.replaceChildren(head, family);
        if (row.description) {
            const description = document.createElement('p');
            description.textContent = row.description;
            description.className = 'pm-page-subtitle';
            head.insertBefore(description, note);
        }
    }

    function classMenu(button, selected, update) {
        const panel = document.createElement('div');
        panel.popover = 'auto';
        Object.assign(panel.style, {margin: '0', padding: '8px 12px', border: '1px solid #d5d1cb',
            borderRadius: '4px', maxHeight: '45vh', overflowY: 'auto', background: '#fff'});
        panel.setAttribute('aria-label', 'Applied classes');
        button.after(panel);
        const label = button.querySelector('.dash-dropdown-value');
        function showSelection() {
            label.textContent = selected.size ? [...selected].join(', ') : 'All applied classes';
        }
        function setOptions(classes) {
            for (const value of selected) {
                if (!classes.includes(value)) selected.delete(value);
            }
            panel.replaceChildren();
            for (const value of classes) {
                const option = document.createElement('label');
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = selected.has(value);
                option.style.cssText = 'display:block;white-space:nowrap;cursor:pointer';
                checkbox.onchange = () => {
                    if (checkbox.checked) selected.add(value); else selected.delete(value);
                    showSelection();
                    update();
                };
                option.append(checkbox, document.createTextNode(' ' + value));
                panel.append(option);
            }
            showSelection();
        }
        panel.ontoggle = () => button.setAttribute('aria-expanded', String(panel.matches(':popover-open')));
        button.onclick = () => {
            const rect = button.getBoundingClientRect();
            Object.assign(panel.style, {top: rect.bottom + 'px', left: rect.left + 'px', minWidth: rect.width + 'px'});
            panel.togglePopover();
        };
        return setOptions;
    }

    window.bindNativeMotifs = async function(container, org, id) {
        const catalog = await getCatalog(org);
        if (id) return detail(container, org, id, catalog[id]);
        const search = container.querySelector('#motif-search');
        if (!search) return;
        const sections = [...container.querySelectorAll('#motif-library-content details[data-export-section]')];
        const classes = sections.map(el => JSON.parse(el.querySelector('summary').id).index);
        const libraries = [...container.querySelectorAll('[id*="motif-library-library-card"]')];
        const stats = container.querySelector('#motif-library-stats').firstElementChild.lastElementChild;
        const badges = stats.firstElementChild.children;
        const selected = new Set();
        let library = '', visible = new Set(Object.keys(catalog));
        const lookup = Object.entries(catalog).map(([id, row]) => [id, row,
            [id,row.name,row.description,row.family,row.pdb,row.ec].join('\n').toLocaleLowerCase()]);
        const message = document.createElement('p');
        message.className = 'pm-page-subtitle';
        message.textContent = 'No motifs match these filters.';
        message.hidden = true;
        container.querySelector('#motif-library-content').after(message);

        function filterCards(section) {
            const groups = new Set();
            for (const link of motifLinks(section)) {
                const card = cardOf(link);
                card.hidden = !visible.has(idOf(link));
                groups.add(card.parentElement.parentElement);
                for (const button of card.querySelectorAll('button')) {
                    button.disabled = true;
                    button.title = 'Available in the installed dashboard';
                }
            }
            for (const family of groups) {
                family.hidden = motifLinks(family).every(link => cardOf(link).hidden);
            }
        }

        function update() {
            const term = search.value.trim().toLocaleLowerCase();
            const matches = lookup.filter(([, row, keywords]) =>
                (!library || row.libraries.includes(library)) &&
                (!selected.size || selected.has(classes[row.section])) &&
                (!term || keywords.includes(term)));
            visible = new Set(matches.map(([id]) => id));
            const rows = matches.map(([, row]) => row);
            const counts = [rows.length, rows.filter(row => row.bench).length,
                new Set(rows.map(row => row.family).filter(Boolean)).size, new Set(rows.map(row => row.section)).size];
            counts.forEach((n,i) => badges[i].firstElementChild.textContent = String(n));
            const active = libraries.find(el => JSON.parse(el.id).value === library);
            stats.lastElementChild.textContent = 'Showing: ' + (active?.querySelector('.material-symbols-outlined')?.nextElementSibling?.textContent || 'All libraries');
            for (const tile of libraries) { tile.setAttribute('aria-pressed', String(tile === active)); tile.style.outline = tile === active ? '2px solid var(--pm-primary)' : ''; }
            message.hidden = rows.length !== 0;
            sections.forEach((section, i) => {
                const subset = rows.filter(row => row.section === i);
                section.hidden = subset.length === 0;
                const strip = section.querySelector('summary > div').children;
                strip[1].lastElementChild.textContent = `${subset.length} motifs · ${new Set(subset.map(row => row.family)).size} families · ${subset.filter(row => row.bench).length} benchmarked`;
                strip[2].hidden = Boolean(term || library || selected.size);
                if (term && matches.length <= 60 && subset.length) section.open = true;
                filterCards(section);
                if (section.open && subset.length) window.loadNativeSection(section, org).then(() => filterCards(section));
            });
        }

        sections.forEach(section => {
            section.ontoggle = async () => {
                if (section.open) { await window.loadNativeSection(section, org); filterCards(section); }
            };
        });
        const setClassOptions = classMenu(container.querySelector('#motif-enzyme-class-filter'), selected, update);
        function refreshClassOptions() {
            const present = new Set(lookup.filter(([,row]) => !library || row.libraries.includes(library))
                .map(([,row]) => classes[row.section]));
            setClassOptions(classes.filter(name => name !== 'Needs classification' && present.has(name)));
        }
        for (const tile of libraries) {
            const key = JSON.parse(tile.id).value;
            tile.tabIndex = 0;
            tile.setAttribute('role','button');
            tile.onclick = () => { library = key === library ? '' : key; refreshClassOptions(); update(); };
            tile.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); tile.click(); } };
        }
        refreshClassOptions();
        search.oninput = update;
        update();
    };
})();
