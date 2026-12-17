// three.js WebGL renderer for the main state map.
//
// The D3/SVG map stays the single source of truth for geometry, colours,
// tooltips and click targets. This module mirrors whatever the SVG currently
// paints into a WebGL canvas. The SVG is made fully transparent (opacity:0)
// once WebGL is live, which keeps every pointer event and D3 zoom gesture
// intact while three.js becomes the visible paint layer.
//
// The village network (#network-view / #network-svg) is deliberately NOT
// touched here: it keeps its own SVG/D3 renderer.
import * as THREE from 'three';
import { SVGLoader } from '/vendor/SVGLoader.js';

const LAYER_ORDER = [
  'zones',
  'districts',
  'parliament',
  'assembly',
  'subdistricts',
  'grid',
  'villages',
  'tiers',
  'hq',
];

const IDENTITY = { x: 0, y: 0, k: 1 };

export function createThreeMap({ canvas, mapEl, layers, svg }) {
  if (!canvas || !mapEl || !svg || !window.WebGLRenderingContext) {
    return { resize() {}, scheduleSync() {}, applyTransform() {}, enabled: false };
  }

  let renderer = null;
  let scene = null;
  let camera = null;
  let root = null;
  let gridMesh = null;
  let width = 0;
  let height = 0;
  let enabled = false;
  let scheduled = false;

  const loader = new SVGLoader();
  const elementCache = new WeakMap();
  const labelCache = new WeakMap();
  const colorCache = new Map();
  let liveElements = new Set();
  let liveLabels = new Set();

  // ------------------------------------------------------------------ colour
  function parseColor(value) {
    if (!value || value === 'none' || value === 'transparent') return null;
    let match = value.match(/rgba?\(([^)]+)\)/i);
    if (match) {
      const parts = match[1]
        .split(/[,/\s]+/)
        .filter(Boolean)
        .map(Number);
      return {
        r: (parts[0] || 0) / 255,
        g: (parts[1] || 0) / 255,
        b: (parts[2] || 0) / 255,
        a: parts.length > 3 ? parts[3] : 1,
      };
    }
    match = value.match(/^#([0-9a-f]+)$/i);
    if (match) {
      let hex = match[1];
      if (hex.length === 3 || hex.length === 4) {
        hex = hex
          .split('')
          .map((ch) => ch + ch)
          .join('');
      }
      const num = parseInt(hex.slice(0, 6), 16);
      return {
        r: ((num >> 16) & 255) / 255,
        g: ((num >> 8) & 255) / 255,
        b: (num & 255) / 255,
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    try {
      const color = new THREE.Color(value).getHex(THREE.SRGBColorSpace);
      return {
        r: ((color >> 16) & 255) / 255,
        g: ((color >> 8) & 255) / 255,
        b: (color & 255) / 255,
        a: 1,
      };
    } catch (error) {
      return null;
    }
  }

  // getComputedStyle returns sRGB floats; three.js materials need working-space
  // colours. A small cache keeps the 8k village-grid cells cheap.
  function workingColor(r, g, b) {
    const key = `${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)}`;
    let color = colorCache.get(key);
    if (!color) {
      color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
      colorCache.set(key, color);
    }
    return color;
  }

  function setMaterialColor(material, color) {
    material.color.copy(workingColor(color.r, color.g, color.b));
  }

  function styleOf(el) {
    const cs = window.getComputedStyle(el);
    return {
      display: cs.display,
      visibility: cs.visibility,
      opacity: Number.isFinite(parseFloat(cs.opacity)) ? parseFloat(cs.opacity) : 1,
      fill: parseColor(cs.fill),
      fillOpacity: Number.isFinite(parseFloat(cs.fillOpacity)) ? parseFloat(cs.fillOpacity) : 1,
      stroke: parseColor(cs.stroke),
      strokeOpacity: Number.isFinite(parseFloat(cs.strokeOpacity)) ? parseFloat(cs.strokeOpacity) : 1,
    };
  }

  function descriptorOf(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'path') return { type: 'path', d: el.getAttribute('d') || '' };
    if (tag === 'rect') {
      return {
        type: 'rect',
        x: parseFloat(el.getAttribute('x')) || 0,
        y: parseFloat(el.getAttribute('y')) || 0,
        w: parseFloat(el.getAttribute('width')) || 0,
        h: parseFloat(el.getAttribute('height')) || 0,
      };
    }
    if (tag === 'circle') {
      return {
        type: 'circle',
        cx: parseFloat(el.getAttribute('cx')) || 0,
        cy: parseFloat(el.getAttribute('cy')) || 0,
        r: parseFloat(el.getAttribute('r')) || 0,
      };
    }
    return null;
  }

  // ---------------------------------------------------------------- geometry
  function shapesFor(descriptor) {
    const shapes = [];
    if (descriptor.type === 'path') {
      if (!descriptor.d) return shapes;
      let data;
      try {
        const d = descriptor.d.replace(/"/g, '');
        data = loader.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
      } catch (error) {
        return shapes;
      }
      for (const path of data.paths) {
        try {
          shapes.push(...path.toShapes(true));
        } catch (error) {
          // Ignore degenerate sub-paths; D3 occasionally emits tiny slivers.
        }
      }
      return shapes;
    }
    if (descriptor.type === 'rect') {
      const { x, y, w, h } = descriptor;
      if (w <= 0 || h <= 0) return shapes;
      const shape = new THREE.Shape();
      shape.moveTo(x, y);
      shape.lineTo(x + w, y);
      shape.lineTo(x + w, y + h);
      shape.lineTo(x, y + h);
      shape.closePath();
      shapes.push(shape);
      return shapes;
    }
    if (descriptor.type === 'circle') {
      const { cx, cy, r } = descriptor;
      if (r <= 0) return shapes;
      const shape = new THREE.Shape();
      shape.absarc(cx, cy, r, 0, Math.PI * 2, false);
      shapes.push(shape);
      return shapes;
    }
    return shapes;
  }

  function makeMaterial() {
    return new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }

  function buildElement(descriptor) {
    const group = new THREE.Group();
    const fills = [];
    const lines = [];
    for (const shape of shapesFor(descriptor)) {
      const geometry = new THREE.ShapeGeometry(shape, 8);
      const mesh = new THREE.Mesh(geometry, makeMaterial());
      group.add(mesh);
      fills.push(mesh);

      const points = shape.extractPoints(8);
      for (const ring of [points.shape, ...points.holes]) {
        if (!ring || ring.length < 2) continue;
        const line = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(ring),
          new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 1,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        group.add(line);
        lines.push(line);
      }
    }
    return { group, fills, lines };
  }

  function disposeGroup(group) {
    group.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    });
    root.remove(group);
  }

  function syncElement(el, order) {
    const style = styleOf(el);
    const descriptor = descriptorOf(el);
    if (!descriptor) return;
    const key = JSON.stringify(descriptor);

    let record = elementCache.get(el);
    if (!record || record.key !== key) {
      if (record) disposeGroup(record.group);
      record = buildElement(descriptor);
      record.key = key;
      elementCache.set(el, record);
      root.add(record.group);
    }

    const hidden =
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity <= 0;
    record.group.visible = !hidden;
    record.group.renderOrder = order;
    if (hidden) return;

    const fillAlpha = style.fill ? style.fill.a * style.opacity * style.fillOpacity : 0;
    for (const mesh of record.fills) {
      mesh.visible = fillAlpha > 0.002;
      if (mesh.visible) {
        setMaterialColor(mesh.material, style.fill);
        mesh.material.opacity = Math.min(1, fillAlpha);
      }
    }

    const strokeAlpha = style.stroke ? style.stroke.a * style.opacity * style.strokeOpacity : 0;
    for (const line of record.lines) {
      line.visible = strokeAlpha > 0.002;
      if (line.visible) {
        setMaterialColor(line.material, style.stroke);
        line.material.opacity = Math.min(1, strokeAlpha);
      }
    }
  }

  // The village grid has ~9k cells. Batch them into one vertex-coloured mesh
  // instead of thousands of individual draw calls.
  function syncGrid(items, order) {
    const positions = [];
    const colors = [];
    for (const { el, style } of items) {
      const descriptor = descriptorOf(el);
      if (descriptor.type !== 'rect' || !style.fill) continue;
      const alpha = style.fill.a * style.opacity * style.fillOpacity;
      if (alpha <= 0.002) continue;
      const color = workingColor(style.fill.r, style.fill.g, style.fill.b);
      const { x, y, w, h } = descriptor;
      const corners = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y],
        [x + w, y + h],
        [x, y + h],
      ];
      for (const [px, py] of corners) {
        positions.push(px, py, 0.02);
        colors.push(color.r, color.g, color.b, alpha);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    if (!gridMesh) {
      gridMesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      root.add(gridMesh);
    } else {
      gridMesh.geometry.dispose();
      gridMesh.geometry = geometry;
    }
    gridMesh.visible = positions.length > 0;
    gridMesh.renderOrder = order;
  }

  // ------------------------------------------------------------------ labels
  function disposeLabel(record) {
    if (record.texture) record.texture.dispose();
    if (record.sprite) {
      record.sprite.material.dispose();
      root.remove(record.sprite);
    }
  }

  function buildLabel(nameEl, valueEl, x, y) {
    const nameStyle = window.getComputedStyle(nameEl);
    const valueStyle = window.getComputedStyle(valueEl);
    const fontSize = parseFloat(nameStyle.fontSize) || 20;
    const lineHeight = fontSize * 1.25;
    const pad = 12;
    const dpr = 2;

    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `${nameStyle.fontWeight} ${fontSize}px ${nameStyle.fontFamily}`;
    const nameWidth = probe.measureText(nameEl.textContent || '').width;
    probe.font = `${valueStyle.fontWeight} ${fontSize}px ${valueStyle.fontFamily}`;
    const valueWidth = probe.measureText(valueEl.textContent || '').width;

    const cssWidth = Math.max(nameWidth, valueWidth) + pad * 2;
    const cssHeight = lineHeight * 2 + pad * 2;
    const canvas2d = document.createElement('canvas');
    canvas2d.width = Math.ceil(cssWidth * dpr);
    canvas2d.height = Math.ceil(cssHeight * dpr);
    const ctx = canvas2d.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const drawLine = (el, cs, cy) => {
      ctx.font = `${cs.fontWeight} ${fontSize}px ${cs.fontFamily}`;
      ctx.lineWidth = parseFloat(cs.strokeWidth) || 5;
      ctx.strokeStyle = cs.stroke || '#111';
      ctx.strokeText(el.textContent || '', cssWidth / 2, cy);
      ctx.fillStyle = cs.fill || '#fff';
      ctx.fillText(el.textContent || '', cssWidth / 2, cy);
    };
    drawLine(nameEl, nameStyle, pad + lineHeight / 2);
    drawLine(valueEl, valueStyle, pad + lineHeight * 1.5);

    const texture = new THREE.CanvasTexture(canvas2d);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    sprite.scale.set(cssWidth, cssHeight, 1);
    sprite.position.set(x, y + fontSize * 0.55, 0.3);
    return { sprite, texture };
  }

  function syncLabel(groupEl, order) {
    const match = String(groupEl.getAttribute('transform') || '').match(
      /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/,
    );
    const x = match ? parseFloat(match[1]) : 0;
    const y = match ? parseFloat(match[2]) : 0;
    const nameEl = groupEl.querySelector('.zone-label-name');
    const valueEl = groupEl.querySelector('.zone-label-value');
    if (!nameEl || !valueEl || window.getComputedStyle(groupEl).display === 'none') return;

    const key = [
      x,
      y,
      nameEl.textContent,
      valueEl.textContent,
      window.getComputedStyle(nameEl).fill,
      window.getComputedStyle(valueEl).fill,
      window.getComputedStyle(nameEl).stroke,
    ].join('|');

    let record = labelCache.get(groupEl);
    if (!record || record.key !== key) {
      if (record) disposeLabel(record);
      record = buildLabel(nameEl, valueEl, x, y);
      record.key = key;
      labelCache.set(groupEl, record);
      root.add(record.sprite);
    }
    record.sprite.visible = true;
    record.sprite.renderOrder = order;
  }

  function parseTransform(value) {
    const match = String(value || '').match(
      /translate\(\s*([-\d.eE]+)[ ,]+([-\d.eE]+)\s*\)\s*scale\(\s*([-\d.eE]+)\s*\)/,
    );
    if (!match) return IDENTITY;
    return {
      x: parseFloat(match[1]) || 0,
      y: parseFloat(match[2]) || 0,
      k: parseFloat(match[3]) || 1,
    };
  }

  // ------------------------------------------------------------------- setup
  function init() {
    if (enabled) return true;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      scene = new THREE.Scene();
      camera = new THREE.OrthographicCamera(0, Math.max(1, width), 0, Math.max(1, height), -1000, 1000);
      camera.position.z = 500;
      root = new THREE.Group();
      scene.add(root);
      enabled = true;
      mapEl.classList.add('three-active');
      return true;
    } catch (error) {
      console.warn('[three-map] WebGL unavailable; keeping the SVG map', error);
      return false;
    }
  }

  function readTransform() {
    const gEl = document.getElementById('g');
    return parseTransform(gEl && gEl.getAttribute('transform'));
  }

  function render() {
    try {
      renderer.render(scene, camera);
    } catch (error) {
      console.warn('[three-map] render failed', error);
    }
  }

  // Zoom only moves and scales the existing meshes, so it can skip the
  // expensive style/geometry walk entirely (the village grid has ~9k cells).
  function applyTransform() {
    if (!enabled || !root) return;
    const transform = readTransform();
    root.position.set(transform.x, transform.y, 0);
    root.scale.set(transform.k, transform.k, 1);
    render();
  }

  function sync() {
    if (!enabled || !root) return;
    const mode = svg.getAttribute('data-m');
    root.visible = mode !== 'network' && mode !== 'team';
    if (!root.visible) return;

    const transform = readTransform();
    root.position.set(transform.x, transform.y, 0);
    root.scale.set(transform.k, transform.k, 1);

    const activeElements = new Set();
    const activeLabels = new Set();
    let gridActive = false;
    let order = 0;

    for (const name of LAYER_ORDER) {
      const groupEl = layers[name] && layers[name].node();
      if (!groupEl) continue;
      const groupStyle = window.getComputedStyle(groupEl);
      if (groupStyle.display === 'none' || groupStyle.visibility === 'hidden') continue;

      const gridItems = [];
      for (const child of groupEl.children) {
        if (child.tagName.toLowerCase() === 'g' && child.classList.contains('zone-label')) continue;
        if (name === 'grid' && child.tagName.toLowerCase() === 'rect') {
          gridItems.push({ el: child, style: styleOf(child) });
          continue;
        }
        activeElements.add(child);
        syncElement(child, order++);
      }
      if (name === 'grid') {
        gridActive = true;
        syncGrid(gridItems, order++);
      }
      if (name === 'zones') {
        for (const labelEl of groupEl.querySelectorAll('g.zone-label')) {
          activeLabels.add(labelEl);
          syncLabel(labelEl, order++);
        }
      }
    }

    if (gridMesh && !gridActive) gridMesh.visible = false;
    for (const el of liveElements) {
      if (activeElements.has(el)) continue;
      const record = elementCache.get(el);
      if (record) disposeGroup(record.group);
      elementCache.delete(el);
    }
    liveElements = activeElements;
    for (const el of liveLabels) {
      if (activeLabels.has(el)) continue;
      const record = labelCache.get(el);
      if (record) disposeLabel(record);
      labelCache.delete(el);
    }
    liveLabels = activeLabels;

    render();
  }

  function scheduleSync() {
    if (!enabled || scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  }

  function resize(nextWidth, nextHeight) {
    width = Math.max(1, nextWidth);
    height = Math.max(1, nextHeight);
    if (!init()) return;
    camera.left = 0;
    camera.right = width;
    camera.top = 0;
    camera.bottom = height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    scheduleSync();
  }

  return {
    resize,
    scheduleSync,
    applyTransform,
    get enabled() {
      return enabled;
    },
  };
}
