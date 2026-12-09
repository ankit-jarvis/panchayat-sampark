// Team Appointment showcase. The rows come from Data/Tracker.xlsx sheet 3,
// materialised as public/team-appointments.json by scripts/build-team-data.py.
// The shape mirrors the reference org tree: Pradesh → Zone (clubbed with its
// क्षेत्रीय प्रवासी) → Zila → Vidhan Sabha.
(() => {
  const tree = document.getElementById('team-tree');
  if (!tree) return;

  const $ = (id) => document.getElementById(id);
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[ch]);

  const LABELS = { प्रदेश: 'टीम', प्रवासी: 'ज़ोन', ज़ोन: 'ज़िला', ज़िला: 'विधानसभा' };
  const LEVEL_TITLE = { Pradesh: 'प्रदेश', Zone: 'ज़ोन', Zila: 'ज़िला', 'Vidhan Sabha': 'विधानसभा' };
  const PRAVASI_TITLE = 'क्षेत्रीय प्रवासी';
  const NATIONAL_TITLE = 'राष्ट्रीय टीम सदस्य';
  const NATIONAL_LABEL = 'राष्ट्रीय';

  function buildTree(rows, zoneOrder) {
    const root = { t: 'उत्तर प्रदेश', l: 'प्रदेश', k: new Map(), p: [] };
    const node = (parent, key, label) => {
      if (!parent.k.has(key)) parent.k.set(key, { t: key, l: label, k: new Map(), p: [] });
      return parent.k.get(key);
    };

    // Each क्षेत्रीय प्रवासी is clubbed with their zone, so the zone card is the
    // single home for the regional team and that zone's zila/AC branches.
    const zoneNode = (row) =>
      node(root, row.zone || PRAVASI_TITLE, row.zone ? 'ज़ोन' : 'प्रवासी');

    // राष्ट्रीय टीम सदस्य is an advisory group above the zones, so give it its
    // own Pradesh-level block instead of mixing it into the state team card.
    const nationalNode = () => node(root, NATIONAL_TITLE, NATIONAL_LABEL);
    const isNational = (row) =>
      /राष्ट्रीय\s*टीम\s*सदस्य/.test(`${row.role || ''} ${row.designation || ''}`);

    for (const row of rows) {
      let target = root;
      if (row.level === 'Pradesh' && isNational(row)) {
        target = nationalNode();
      } else if (row.level === 'Zone' || row.level === 'Pravasi') {
        target = zoneNode(row);
      } else if (row.level === 'Vidhan Sabha') {
        target = node(node(zoneNode(row), row.zila, 'ज़िला'), row.ac, 'विधानसभा');
      } else if (row.level === 'Zila') {
        target = node(zoneNode(row), row.zila, 'ज़िला');
      }
      target.p.push(row);
    }

    // Keep the tracker's zone order, with the national team before the zones.
    const zoneKeys = zoneOrder.length
      ? zoneOrder
      : [...root.k.keys()].filter((key) => key !== NATIONAL_TITLE);
    const order = [NATIONAL_TITLE, ...zoneKeys];
    const rank = (key) => {
      const at = order.indexOf(key);
      return at < 0 ? order.length : at;
    };
    const sortTree = (parent) => {
      const entries = [...parent.k.entries()];
      entries.sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'hi'));
      parent.k.clear();
      for (const [key, value] of entries) {
        parent.k.set(key, value);
        sortTree(value);
      }
    };
    sortTree(root);
    return root;
  }

  function count(node) {
    const own = { a: 0, w: 0 };
    for (const person of node.p) {
      if (/appoint/i.test(person.status)) own.a += 1;
      else own.w += 1;
    }
    let children = 0;
    for (const child of node.k.values()) {
      const sub = count(child);
      own.a += sub.a;
      own.w += sub.w;
      children += 1 + sub.children;
    }
    return { ...own, children };
  }

  function statusBadges(row) {
    const verified = row.verification === 'Verified'
      ? { label: 'सत्यापित', cls: 'verified' }
      : row.verification === 'Not Verified'
        ? { label: 'असत्यापित', cls: 'unverified' }
        : { label: 'सत्यापन: —', cls: 'unknown' };
    const duty = row.dutyInfo === 'हाँ'
      ? { label: 'दायित्व: हाँ', cls: 'duty-yes' }
      : row.dutyInfo === 'नहीं'
        ? { label: 'दायित्व: नहीं', cls: 'duty-no' }
        : row.dutyInfo === 'जानकारी नहीं दी'
          ? { label: 'दायित्व: जानकारी नहीं दी', cls: 'unknown' }
          : { label: 'दायित्व: —', cls: 'unknown' };
    return `<div class="team-person-meta">
      <span class="team-badge team-badge-${verified.cls}">${verified.label}</span>
      <span class="team-badge team-badge-${duty.cls}">${duty.label}</span>
    </div>`;
  }

  function personHtml(row) {
    const title = [row.designation, row.verification, `दायित्व: ${row.dutyInfo || '—'}`, row.mobile && `मो: ${row.mobile}`]
      .filter(Boolean).join(' · ');
    const role = row.role
      ? `<span class="team-role${/सह/.test(row.role) ? ' team-role-sub' : ''}">${esc(row.role)}</span>`
      : '';
    const designation = row.designation ? `<small>${esc(row.designation)}</small>` : '';
    return `<div class="team-person"${title ? ` title="${esc(title)}"` : ''}>
      <div class="team-person-name">${role}${esc(row.name)}</div>
      ${designation}
      ${statusBadges(row)}
    </div>`;
  }

  function nodeHtml(node, depth, stats) {
    const counts = stats.get(node) || count(node);
    const kids = [...node.k.values()];
    const statusClass = counts.a ? '' : counts.w ? ' team-chip-wait' : ' team-chip-none';
    const chip = counts.a || counts.w
      ? `<span class="team-chip${statusClass}">${counts.a} नियुक्त${counts.w ? ` · ${counts.w} लंबित` : ''}</span>`
      : '<span class="team-chip team-chip-none">डेटा नहीं</span>';
    const toggle = kids.length
      ? `<span class="team-toggle" aria-hidden="true">${kids.length} ${LABELS[node.l] || ''}</span>`
      : '';
    const search = [node.t, ...node.p.map((person) => person.name)].join(' ').toLowerCase();
    // Show Pradesh → the six zone cards (each with its क्षेत्रीय प्रवासी) on load;
    // deeper levels open on demand.
    const open = depth === 0 ? ' open' : '';
    const buttonAttrs = kids.length ? ' role="button" tabindex="0"' : '';
    const childList = kids.length
      ? `<ul class="team-children${kids.length === 1 ? ' team-children-single' : ''}">${kids
          .map((child) => nodeHtml(child, depth + 1, stats)).join('')}</ul>`
      : '';

    const carriesPravasi = node.p.some((person) => person.level === 'Pravasi');
    const cardClass = `team-node-card team-l${depth}${carriesPravasi ? ' team-pravasi' : ''}`;
    return `<li class="team-node${open}" data-s="${esc(search)}">
      <div class="${cardClass}"${buttonAttrs}>
        <div class="team-node-label">${esc(node.l)}</div>
        <div class="team-node-title">${esc(node.t)}</div>
        <div class="team-people">${node.p.map(personHtml).join('')}</div>
        <div class="team-node-foot">${chip}${toggle}</div>
      </div>
      ${childList}
    </li>`;
  }

  function render(data) {
    const root = buildTree(data.rows || [], data.zoneOrder || []);
    const stats = new Map();
    const collect = (node) => {
      stats.set(node, count(node));
      for (const child of node.k.values()) collect(child);
    };
    collect(root);
    tree.innerHTML = nodeHtml(root, 0, stats);
    scheduleDraw();
  }

  // The connectors are a single SVG overlay sized to the whole wrap. It is
  // redrawn from the live card geometry so the lines follow every open/close
  // frame instead of being frozen CSS pseudo-elements.
  const wrap = tree.closest('.team-wrap');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let links = wrap?.querySelector(':scope > .team-links') || null;
  if (wrap && !links) {
    links = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    links.setAttribute('class', 'team-links');
    links.setAttribute('aria-hidden', 'true');
    links.setAttribute('focusable', 'false');
    wrap.insertBefore(links, tree);
  }

  let drawQueued = false;
  function scheduleDraw() {
    if (!links || drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      drawLinks();
    });
  }

  function drawLinks() {
    if (!links || !wrap) return;
    const wrapRect = wrap.getBoundingClientRect();
    const width = wrap.offsetWidth;
    const height = wrap.offsetHeight;
    links.setAttribute('width', width);
    links.setAttribute('height', height);
    links.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const segments = [];
    tree.querySelectorAll('li.team-node.open').forEach((li) => {
      const ul = li.querySelector(':scope > ul.team-children');
      if (!ul || ul.offsetParent === null) return;
      const card = li.querySelector(':scope > .team-node-card');
      if (!card) return;

      const cardRect = card.getBoundingClientRect();
      const parentX = cardRect.right - wrapRect.left;
      const parentY = cardRect.top + cardRect.height / 2 - wrapRect.top;
      const spineX = ul.getBoundingClientRect().left - wrapRect.left;

      const rows = [];
      ul.querySelectorAll(':scope > li > .team-node-card').forEach((childCard) => {
        if (childCard.offsetParent === null) return;
        const rect = childCard.getBoundingClientRect();
        rows.push({ x: rect.left - wrapRect.left, y: rect.top + rect.height / 2 - wrapRect.top });
      });
      if (!rows.length) return;

      const n = (value) => value.toFixed(1);
      // Parent card → spine, the vertical spine, then a stub into each child.
      segments.push(`M${n(parentX)},${n(parentY)}H${n(spineX)}`);
      segments.push(`M${n(spineX)},${n(rows[0].y)}V${n(rows[rows.length - 1].y)}`);
      for (const row of rows) segments.push(`M${n(spineX)},${n(row.y)}H${n(row.x)}`);
    });

    links.innerHTML = segments.length ? `<path d="${segments.join(' ')}" />` : '';
  }

  function setOpen(li, open, animate = true) {
    const ul = li?.querySelector(':scope > ul.team-children');
    if (!ul) return;
    const useMotion = animate && !reduceMotion && window.gsap;

    window.gsap?.killTweensOf(ul);

    if (open) {
      li.classList.add('open');
      if (!useMotion) {
        ul.style.display = 'flex';
        ul.style.height = '';
        ul.style.opacity = '';
        ul.style.overflow = '';
        scheduleDraw();
        return;
      }
      ul.style.display = 'flex';
      ul.style.overflow = 'hidden';
      window.gsap.set(ul, { height: 0, opacity: 0 });
      window.gsap.to(ul, {
        height: 'auto',
        opacity: 1,
        duration: 0.34,
        ease: 'power2.out',
        onUpdate: scheduleDraw,
        onComplete: () => {
          ul.style.height = '';
          ul.style.opacity = '';
          ul.style.overflow = '';
          scheduleDraw();
        },
      });
      window.gsap.fromTo(
        ul.querySelectorAll(':scope > li > .team-node-card'),
        { opacity: 0, x: -8 },
        { opacity: 1, x: 0, duration: 0.3, stagger: 0.03, ease: 'power2.out', clearProps: 'opacity,transform' },
      );
    } else {
      li.classList.remove('open');
      if (!useMotion) {
        ul.style.display = 'none';
        scheduleDraw();
        return;
      }
      ul.style.overflow = 'hidden';
      window.gsap.to(ul, {
        height: 0,
        opacity: 0,
        duration: 0.26,
        ease: 'power2.in',
        onUpdate: scheduleDraw,
        onComplete: () => {
          ul.style.display = 'none';
          ul.style.height = '';
          ul.style.opacity = '';
          ul.style.overflow = '';
          scheduleDraw();
        },
      });
    }
    scheduleDraw();
  }

  function toggle(li) {
    const card = li?.querySelector(':scope > .team-node-card');
    if (card?.getAttribute('role') === 'button') setOpen(li, !li.classList.contains('open'));
  }

  tree.addEventListener('click', (event) => {
    toggle(event.target.closest('.team-node'));
  });
  tree.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('.team-node-card');
    if (!card || card.getAttribute('role') !== 'button') return;
    event.preventDefault();
    toggle(card.parentElement);
  });

  $('team-expand').addEventListener('click', () => {
    tree.querySelectorAll('.team-node').forEach((li) => setOpen(li, true));
  });
  $('team-collapse').addEventListener('click', () => {
    tree.querySelectorAll('.team-node').forEach((li, index) => {
      if (index) setOpen(li, false);
    });
  });

  $('team-search').addEventListener('input', (event) => {
    const value = event.target.value.trim().toLowerCase();
    tree.querySelectorAll('.team-hit').forEach((node) => node.classList.remove('team-hit'));
    if (!value) return;
    tree.querySelectorAll('.team-node').forEach((li) => {
      if (!(li.dataset.s || '').includes(value)) return;
      li.querySelector(':scope > .team-node-card')?.classList.add('team-hit');
      let parent = li.parentElement?.closest('.team-node');
      while (parent) {
        setOpen(parent, true, false);
        parent = parent.parentElement?.closest('.team-node');
      }
    });
  });

  // Keep the connectors glued to the cards through any layout change (resize,
  // font swap, or a branch animating its height).
  if (wrap && 'ResizeObserver' in window) {
    new ResizeObserver(scheduleDraw).observe(wrap);
  } else {
    window.addEventListener('resize', scheduleDraw, { passive: true });
  }

  const scriptParams = new URLSearchParams(document.currentScript?.src.split('?')[1] || '');
  const dataVersion = scriptParams.get('v') || scriptParams.get('ui') || '';
  const teamDataUrl = `/team-appointments.json${dataVersion ? `?v=${encodeURIComponent(dataVersion)}` : ''}`;

  // Build the large tree only when the section is close to the viewport. The
  // reserved min-height in CSS keeps the scroll position stable while loading.
  tree.innerHTML = '<li class="team-loading">टीम संरचना लोड हो रही है…</li>';
  let started = false;

  function animateTree() {
    if (!window.gsap) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const cards = tree.querySelectorAll(':scope > li > .team-node-card');
    if (cards.length) {
      window.gsap.from(
        cards,
        reduced
          ? {
              opacity: 0,
              duration: 0.3,
              ease: 'none',
              clearProps: 'opacity',
            }
          : {
              opacity: 0,
              y: 18,
              duration: 0.6,
              stagger: 0.07,
              ease: 'power3.out',
              clearProps: 'opacity,transform',
            },
      );
    }
  }

  function loadTree() {
    if (started) return;
    started = true;
    fetch(teamDataUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`team data → ${response.status}`);
        return response.json();
      })
      .then((data) => {
        render(data);
        animateTree();
      })
      .catch(() => {
        tree.innerHTML = '<li class="team-error">डेटा लोड नहीं हो सका।</li>';
      });
  }

  // Keep the controls together in a fixed bottom-left dock, but only while the
  // team section itself is on screen. The collapsed trigger opens the full bar
  // on hover, keyboard focus or tap.
  const section = tree.closest('.step') || tree;
  const bar = document.querySelector('[data-team-bar]');
  if (bar) {
    const barToggle = document.getElementById('team-bar-toggle');
    const barSearch = document.getElementById('team-search');

    const setBarOpen = (open, focusSearch = false) => {
      bar.classList.toggle('is-open', open);
      barToggle?.setAttribute('aria-expanded', String(open));
      if (open && focusSearch) barSearch?.focus({ preventScroll: true });
    };

    barToggle?.addEventListener('click', () => {
      const open = !bar.classList.contains('is-open');
      setBarOpen(open, open);
    });

    bar.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      setBarOpen(false);
      barToggle?.focus({ preventScroll: true });
    });

    bar.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (!bar.contains(document.activeElement)) setBarOpen(false);
      });
    });

    document.addEventListener('pointerdown', (event) => {
      if (!bar.classList.contains('is-open') || bar.contains(event.target)) return;
      setBarOpen(false);
    });

    const setBarVisible = (visible) => {
      bar.classList.toggle('is-active', visible);
      // The hidden dock must not keep focusable controls in the tab order.
      bar.toggleAttribute('inert', !visible);
      if (!visible) setBarOpen(false);
    };

    setBarVisible(false);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        ([entry]) => setBarVisible(entry.isIntersecting),
        { threshold: 0 },
      ).observe(section);
    } else {
      const updateBar = () => {
        const rect = section.getBoundingClientRect();
        setBarVisible(rect.top < window.innerHeight && rect.bottom > 0);
      };
      updateBar();
      window.addEventListener('scroll', updateBar, { passive: true });
    }
  }

  // ScrollTrigger fetches the tree before the section arrives, so the lazy
  // DOM build never happens in the middle of the team/summaries transition.
  const hasScrollTrigger =
    typeof window.gsap !== 'undefined' && typeof window.ScrollTrigger !== 'undefined';

  if (hasScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    window.ScrollTrigger.create({
      trigger: section,
      start: 'top bottom+=900',
      once: true,
      onEnter: loadTree,
    });
    if (section.getBoundingClientRect().top < window.innerHeight + 900) loadTree();
  } else if ('IntersectionObserver' in window) {
    const loader = new IntersectionObserver(
      (entries, observer) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        loadTree();
      },
      { rootMargin: '900px 0px' },
    );
    loader.observe(section);
  } else {
    loadTree();
  }
})();
