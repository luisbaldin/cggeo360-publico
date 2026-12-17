"use strict";

const municipalityCache = new Map();
const tileCache = new Map();
const MAX_MERCATOR_LAT = 85.05112878;
const BASEMAPS = [
  {
    id: "esri_gray", label: "Claro Minimalista (Esri Gray)", dark: false, maxZoom: 16, attr: "Mapa base · Esri",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: "esri_street", label: "Ruas e Rodovias (Esri Street)", dark: false, maxZoom: 18, attr: "Mapa base · Esri",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: "osm", label: "OpenStreetMap (OSM)", dark: false, maxZoom: 18, attr: "Mapa base · OpenStreetMap",
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  },
  {
    id: "esri_sat", label: "Imagem de Satélite (Esri)", dark: true, maxZoom: 18, attr: "Mapa base · Esri",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: "opentopo", label: "Topográfico (OpenTopoMap)", dark: false, maxZoom: 17, attr: "Mapa base · OpenTopoMap",
    url: (z, x, y) => `https://tile.opentopomap.org/${z}/${x}/${y}.png`,
  },
  {
    id: "esri_dark", label: "Modo Escuro (Esri Dark)", dark: true, maxZoom: 16, attr: "Mapa base · Esri",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: "none", label: "Sem mapa base (local)", dark: false, maxZoom: 18, attr: "",
    url: null,
  },
];

function lonToX(lon) {
  return (lon + 180) / 360;
}

function latToY(lat) {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const rad = clamped * Math.PI / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function xToLon(x) {
  return x * 360 - 180;
}

function yToLat(y) {
  const clamped = Math.max(0, Math.min(1, y));
  const n = Math.PI - 2 * Math.PI * clamped;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function loadMuniMinZoom() {
  try {
    const raw = Number(localStorage.getItem("geopnc_muni_zoom"));
    if (Number.isInteger(raw) && raw >= 4 && raw <= 14) return raw;
  } catch {}
  return 7;
}

function saveMuniMinZoom(value) {
  try {
    localStorage.setItem("geopnc_muni_zoom", String(value));
  } catch {}
}

function createGeoPNCMap(prefix, national = false) {
  const canvas = document.getElementById(prefix + "-map");
  const ctx = canvas.getContext("2d");
  const feedback = document.getElementById(prefix + "-map-status");
  const card = document.getElementById(prefix + "-feature");
  const controls = document.getElementById(national ? "br-stages" : "map-stages");
  const layersPanel = document.getElementById(prefix + "-map-layers-panel");
  const stages = {
    estimado: {label: "Estimado", color: "#b26c07", fill: "#f6c94f68"},
    producao: {label: "Em produção", color: "#225fbd", fill: "#4f8de277"},
    publicado: {label: "Publicado", color: "#077451", fill: "#31a98177"},
  };
  const order = Object.keys(stages);
  const activeStages = new Set(order);
  let uf, outline, products = [], demo = false;
  let country = [], countrySource = null, focusCode = null;
  let selected = new Set(), camera, base, municipalities = [], features = [];
  let featureCanvas = null, drawScheduled = false;
  let picked = null, drag = null, timer = null, pending = null, mapVisible = false;
  let requestVersion = 0;
  let municipalGeneration = 0;
  let municipalStatus = "";
  let layerStatus = "";
  let showStates = true;
  let showMunis = true;
  let muniMinZoom = loadMuniMinZoom();
  let basemapId = "esri_gray";
  const label = value => new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 2}).format(value);

  for (const [key, stage] of Object.entries(stages).reverse()) {
    const item = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = true;
    input.dataset.stage = key;
    input.addEventListener("change", () => {
      if (input.checked) activeStages.add(key); else activeStages.delete(key);
      replaceFeatures(features.filter(feature => activeStages.has(feature.situacao)));
      showFeature(null);
      update();
    });
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.setProperty("--color", stage.color);
    item.append(input, swatch, stage.label);
    controls.append(item);
  }

  if (layersPanel) {
    const limitsGroup = document.createElement("div");
    limitsGroup.className = "map-layers-group";
    const limitsTitle = document.createElement("div");
    limitsTitle.className = "map-layers-title";
    limitsTitle.textContent = "Limites Territoriais (IBGE)";
    limitsGroup.append(limitsTitle);

    const addBoundaryOption = (text, swatchColor, checked, onChange) => {
      const opt = document.createElement("label");
      opt.className = "map-layer-opt";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = checked;
      input.addEventListener("change", () => onChange(input.checked));
      const swatch = document.createElement("span");
      swatch.className = "line-swatch";
      swatch.style.background = swatchColor;
      const caption = document.createElement("span");
      caption.textContent = text;
      opt.append(input, swatch, caption);
      limitsGroup.append(opt);
      return caption;
    };

    addBoundaryOption("Limite dos Estados", "#243b53", true, checked => {
      showStates = checked;
      draw();
    });
    let zoomInput = null;
    const muniCaption = addBoundaryOption(`Limite dos Municípios (Zoom ≥ ${muniMinZoom})`, "#7b91a8", true, checked => {
      showMunis = checked;
      if (zoomInput) zoomInput.disabled = !checked;
      if (checked) loadMunicipalities();
      else {
        municipalStatus = "";
        status();
      }
      draw();
    });

    const zoomRow = document.createElement("label");
    zoomRow.className = "map-layer-zoom";
    const zoomLabel = document.createElement("span");
    zoomLabel.textContent = "Zoom mínimo:";
    zoomInput = document.createElement("input");
    zoomInput.type = "number";
    zoomInput.min = "4";
    zoomInput.max = "14";
    zoomInput.step = "1";
    zoomInput.value = String(muniMinZoom);
    zoomInput.className = "map-zoom-input";
    zoomInput.setAttribute("aria-label", "Zoom mínimo para exibir municípios");
    const applyZoom = () => {
      const parsed = parseInt(zoomInput.value, 10);
      if (!Number.isFinite(parsed)) return;
      const clamped = Math.max(4, Math.min(14, parsed));
      if (String(clamped) !== zoomInput.value) zoomInput.value = String(clamped);
      muniMinZoom = clamped;
      saveMuniMinZoom(clamped);
      muniCaption.textContent = `Limite dos Municípios (Zoom ≥ ${clamped})`;
      if (showMunis) loadMunicipalities();
      draw();
    };
    zoomInput.addEventListener("input", applyZoom);
    zoomInput.addEventListener("change", () => {
      if (!zoomInput.value) zoomInput.value = String(muniMinZoom);
      applyZoom();
    });
    zoomRow.append(zoomLabel, zoomInput);
    limitsGroup.append(zoomRow);

    const basemapGroup = document.createElement("div");
    basemapGroup.className = "map-layers-group";
    const basemapTitle = document.createElement("div");
    basemapTitle.className = "map-layers-title";
    basemapTitle.textContent = "Mapa Base (Sem API Key)";
    basemapGroup.append(basemapTitle);

    for (const bm of BASEMAPS) {
      const opt = document.createElement("label");
      opt.className = "map-layer-opt";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = prefix + "-basemap";
      input.value = bm.id;
      input.checked = bm.id === basemapId;
      input.addEventListener("change", () => {
        if (!input.checked) return;
        basemapId = bm.id;
        status();
        draw();
      });
      const caption = document.createElement("span");
      caption.textContent = bm.label;
      opt.append(input, caption);
      basemapGroup.append(opt);
    }

    layersPanel.append(limitsGroup, basemapGroup);
  }

  function currentBasemap() {
    return BASEMAPS.find(item => item.id === basemapId) || BASEMAPS[0];
  }

  function zoomLevel() {
    return camera ? Math.log2(camera.worldPx / 256) : 4;
  }

  function bounds(geometry) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    function visit(list) {
      if (typeof list[0] === "number") {
        box[0] = Math.min(box[0], list[0]); box[1] = Math.min(box[1], list[1]);
        box[2] = Math.max(box[2], list[0]); box[3] = Math.max(box[3], list[1]);
      } else {
        for (const item of list) visit(item);
      }
    }
    visit(geometry.coordinates);
    return box;
  }

  function viewBox() {
    const halfW = canvas.width / (2 * camera.worldPx);
    const halfH = canvas.height / (2 * camera.worldPx);
    return [
      xToLon(Math.max(0, camera.mx - halfW)),
      yToLat(Math.min(1, camera.my + halfH)),
      xToLon(Math.min(1, camera.mx + halfW)),
      yToLat(Math.max(0, camera.my - halfH)),
    ];
  }

  function project([lon, lat]) {
    return [
      (lonToX(lon) - camera.mx) * camera.worldPx + canvas.width / 2,
      (latToY(lat) - camera.my) * camera.worldPx + canvas.height / 2,
    ];
  }

  function pathFor(geometry, projectPoint = project) {
    const path = new Path2D();
    const add = (coords, close = false) => {
      coords.forEach((point, index) => {
        const [x, y] = projectPoint(point);
        if (index === 0) path.moveTo(x, y); else path.lineTo(x, y);
      });
      if (close) path.closePath();
    };
    const {type, coordinates} = geometry;
    if (type === "LineString") add(coordinates);
    if (type === "MultiLineString") coordinates.forEach(line => add(line));
    if (type === "Polygon") coordinates.forEach(ring => add(ring, true));
    if (type === "MultiPolygon") coordinates.forEach(polygon => polygon.forEach(ring => add(ring, true)));
    if (type === "Point" || type === "MultiPoint") {
      const points = type === "Point" ? [coordinates] : coordinates;
      points.forEach(point => {
        const [x, y] = projectPoint(point);
        path.moveTo(x + 4, y); path.arc(x, y, 4, 0, 2 * Math.PI);
      });
    }
    return path;
  }
  function isVisible(box, extent) {
    return box[0] <= extent[2] && box[2] >= extent[0] && box[1] <= extent[3] && box[3] >= extent[1];
  }
  function showMunicipalities() {
    return Boolean(camera && showMunis && zoomLevel() >= muniMinZoom);
  }

  function replaceFeatures(rows) {
    features = [];
    featureCanvas = null;
    addFeatures(rows);
  }

  function addFeatures(rows) {
    if (!rows.length || !camera || !canvas.width || !canvas.height) return;
    if (!featureCanvas) {
      featureCanvas = {view: {...camera}, width: canvas.width, height: canvas.height, layers: new Map()};
    }
    const {view, width, height, layers} = featureCanvas;
    const projectForLayer = ([lon, lat]) => [
      (lonToX(lon) - view.mx) * view.worldPx + width / 2,
      (latToY(lat) - view.my) * view.worldPx + height / 2,
    ];
    for (const feature of rows) {
      features.push(feature);
      if (!feature.geometry) continue;
      if (!layers.has(feature.situacao)) {
        const surface = document.createElement("canvas");
        surface.width = width;
        surface.height = height;
        layers.set(feature.situacao, {surface, context: surface.getContext("2d"), hits: []});
      }
      const {context, hits} = layers.get(feature.situacao);
      const path = pathFor(feature.geometry, projectForLayer);
      const stage = stages[feature.situacao];
      const filled = /Polygon|Point/.test(feature.geometry.type);
      context.fillStyle = stage.fill;
      context.strokeStyle = stage.color;
      context.lineWidth = filled ? 1.3 : 2.4;
      context.lineJoin = "round";
      context.lineCap = "round";
      context.setLineDash(feature.referencia ? [6, 4] : []);
      if (filled) context.fill(path, "evenodd");
      context.stroke(path);
      hits.push({path, feature, filled});
    }
  }

  function cachedPlacement() {
    const {view, width, height} = featureCanvas;
    const scaleRatio = camera.worldPx / view.worldPx;
    const cx = (view.mx - camera.mx) * camera.worldPx + canvas.width / 2;
    const cy = (view.my - camera.my) * camera.worldPx + canvas.height / 2;
    return {left: cx - width * scaleRatio / 2, top: cy - height * scaleRatio / 2, xScale: scaleRatio, yScale: scaleRatio};
  }

  function hitFeature(x, y) {
    if (!featureCanvas) return null;
    const {left, top, xScale, yScale} = cachedPlacement();
    const px = (x - left) / xScale, py = (y - top) / yScale;
    if (px < 0 || py < 0 || px > featureCanvas.width || py > featureCanvas.height) return null;
    ctx.setLineDash([]);
    ctx.lineWidth = 10 / Math.max(xScale, yScale);
    for (const stage of [...order].reverse()) {
      const hits = featureCanvas.layers.get(stage)?.hits || [];
      for (let index = hits.length - 1; index >= 0; index--) {
        const {path, feature, filled} = hits[index];
        if ((filled && ctx.isPointInPath(path, px, py, "evenodd")) || ctx.isPointInStroke(path, px, py)) return feature;
      }
    }
    return null;
  }

  function queueDraw() {
    if (drawScheduled) return;
    drawScheduled = true;
    requestAnimationFrame(() => { drawScheduled = false; draw(); });
  }

  function getTile(provider, z, x, y) {
    const key = `${provider.id}/${z}/${x}/${y}`;
    let entry = tileCache.get(key);
    if (!entry) {
      if (tileCache.size >= 400) {
        const oldest = tileCache.keys().next().value;
        tileCache.delete(oldest);
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.referrerPolicy = "origin";
      img.decoding = "async";
      entry = {img, ready: false, failed: false};
      img.onload = () => {
        entry.ready = true;
        queueDraw();
      };
      img.onerror = () => {
        if (img.crossOrigin) {
          img.crossOrigin = null;
          img.removeAttribute("crossorigin");
          img.src = provider.url(z, x, y);
        } else {
          entry.failed = true;
        }
      };
      img.src = provider.url(z, x, y);
      tileCache.set(key, entry);
    }
    return entry;
  }

  function drawBasemap(provider) {
    ctx.fillStyle = provider.dark ? "#1e2630" : "#eaf3fb";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!provider.url || !camera) return;

    const z = Math.max(0, Math.min(provider.maxZoom, Math.round(zoomLevel())));
    const n = 1 << z;
    const tileSize = camera.worldPx / n;
    const originX = canvas.width / 2 - camera.mx * camera.worldPx;
    const originY = canvas.height / 2 - camera.my * camera.worldPx;

    const txMin = Math.max(0, Math.floor(-originX / tileSize));
    const txMax = Math.min(n - 1, Math.floor((canvas.width - originX) / tileSize));
    const tyMin = Math.max(0, Math.floor(-originY / tileSize));
    const tyMax = Math.min(n - 1, Math.floor((canvas.height - originY) / tileSize));

    for (let ty = tyMin; ty <= tyMax; ty++) {
      for (let tx = txMin; tx <= txMax; tx++) {
        const dx = originX + tx * tileSize;
        const dy = originY + ty * tileSize;
        const entry = getTile(provider, z, tx, ty);
        if (entry.ready) {
          ctx.drawImage(entry.img, dx, dy, tileSize + 0.5, tileSize + 0.5);
        } else if (z > 0) {
          const parentKey = `${provider.id}/${z - 1}/${tx >> 1}/${ty >> 1}`;
          const parent = tileCache.get(parentKey);
          if (parent?.ready && parent.img.naturalWidth) {
            const halfW = parent.img.naturalWidth / 2;
            const halfH = parent.img.naturalHeight / 2;
            const sx = (tx & 1) * halfW;
            const sy = (ty & 1) * halfH;
            ctx.drawImage(parent.img, sx, sy, halfW, halfH, dx, dy, tileSize + 0.5, tileSize + 0.5);
          }
        }
      }
    }
  }

  function draw() {
    const basemap = currentBasemap();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!camera || !outline) return;
    drawBasemap(basemap);
    const extent = viewBox();
    if (showStates) {
      const surfaces = national ? country.filter(item => isVisible(item.box, extent)).map(item => item.geometry) : [outline];
      ctx.fillStyle = "#f7fafc";
      ctx.strokeStyle = basemap.url ? (basemap.dark ? "#cbd5e1" : "#243b53") : "#6483a1";
      ctx.lineWidth = basemap.url ? 1.6 : 1.5;
      for (const surface of surfaces) {
        const statePath = pathFor(surface);
        if (!basemap.url) ctx.fill(statePath, "evenodd");
        ctx.stroke(statePath);
      }
    }
    const local = showMunicipalities();
    const visibleMunicipalities = local ? municipalities.filter(municipality => isVisible(municipality.bounds, extent)) : [];
    if (local) {
      ctx.strokeStyle = basemap.dark ? "#94a3b8b0" : (basemap.url ? "#5b769099" : "#afc1d0");
      ctx.lineWidth = .85;
      visibleMunicipalities.forEach(item => ctx.stroke(pathFor(item.geometry)));
    }
    if (featureCanvas) {
      const {left, top, xScale, yScale} = cachedPlacement();
      for (const stage of order) {
        const layer = featureCanvas.layers.get(stage);
        if (layer) ctx.drawImage(layer.surface, left, top, featureCanvas.width * xScale, featureCanvas.height * yScale);
      }
    }
    if (picked?.geometry) {
      ctx.strokeStyle = basemap.dark ? "#fbbf24" : "#10274a";
      ctx.lineWidth = 4;
      ctx.setLineDash(picked.referencia ? [6, 4] : []);
      ctx.stroke(pathFor(picked.geometry));
    }
    ctx.setLineDash([]);
    if (local) drawPlaceNames(visibleMunicipalities, basemap.dark);
  }

  function drawPlaceNames(items, dark = false) {
    const occupied = [];
    ctx.font = "600 11px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const item of items) {
      const [x, y] = project(item.center);
      const width = ctx.measureText(item.name).width + 12;
      const box = [x - width / 2, y - 9, x + width / 2, y + 9];
      if (box[0] < 3 || box[2] > canvas.width - 3 || box[1] < 3 || box[3] > canvas.height - 3 ||
          occupied.some(other => isVisible(other, box))) continue;
      occupied.push(box);
      ctx.fillStyle = dark ? "#f1f5f9" : "#294360";
      ctx.strokeStyle = dark ? "#0f172ad8" : "#ffffffdf";
      ctx.lineWidth = 3;
      ctx.strokeText(item.name, x, y);
      ctx.fillText(item.name, x, y);
    }
  }

  function status() {
    const basemapAttr = currentBasemap().attr;
    feedback.textContent = [layerStatus, municipalStatus, basemapAttr, "Limites territoriais · IBGE"].filter(Boolean).join(" · ");
  }

  function showFeature(feature) {
    picked = feature;
    card.replaceChildren();
    card.hidden = !feature;
    if (!feature) return;
    const product = products.find(row => row.ordem === feature.produto);
    const header = document.createElement("header");
    const name = document.createElement("strong");
    name.textContent = feature.nome || product?.produto || "Feição";
    const close = document.createElement("button");
    close.className = "button secondary";
    close.type = "button";
    close.textContent = "Fechar";
    close.addEventListener("click", () => { showFeature(null); draw(); canvas.focus(); });
    header.append(name, close);
    const detail = document.createElement("p");
    const stage = feature.referencia ? "Referência da estimativa" : stages[feature.situacao].label;
    const showMeasure = value => {
      const measurement = typeof value === "number" ? label(value) + " " + (product?.unidade || "") : value;
      detail.textContent = [product?.produto, national ? feature.uf : null, stage,
        measurement, feature.id ? "ID " + feature.id : null].filter(Boolean).join(" · ");
    };
    showMeasure(feature.medida);
    card.append(header, detail);
    if (feature.medida_pendente && feature.id) {
      showMeasure("Consultando medida…");
      const query = new URLSearchParams({uf: feature.uf, produto: feature.produto, situacao: feature.situacao, id: feature.id});
      fetch("/api/medida-feicao?" + query).then(response => {
        if (!response.ok) throw new Error();
        return response.json();
      }).then(value => {
        feature.medida = value.medida;
        feature.medida_pendente = false;
        if (picked === feature) showMeasure(feature.medida);
      }).catch(() => { if (picked === feature) showMeasure("Medida indisponível"); });
    }
  }

  function fetchMunicipalities(code) {
    if (!municipalityCache.has(code)) {
      municipalityCache.set(code, fetch("/municipios/" + encodeURIComponent(code) + ".json")
        .then(response => {
          if (!response.ok) throw new Error("Malha indisponível.");
          return response.json();
        }).then(rows => rows.map(([, name, geometry, center]) => ({name, geometry, center, bounds: bounds(geometry)})))
        .catch(error => { municipalityCache.delete(code); throw error; }));
    }
    return municipalityCache.get(code);
  }
  async function loadMunicipalities() {
    const generation = ++municipalGeneration;
    if (!showMunis) {
      municipalStatus = "";
      status();
      return;
    }
    if (!showMunicipalities()) {
      municipalStatus = `Amplie (zoom ≥ ${muniMinZoom}) para ver os municípios`;
      status();
      return;
    }
    const codes = national
      ? country.filter(item => isVisible(item.box, viewBox())).map(item => item.code)
      : [uf.codigo_ibge_uf];
    const results = await Promise.allSettled(codes.map(fetchMunicipalities));
    if (generation !== municipalGeneration) return;
    municipalities = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
    municipalStatus = municipalities.length ? "Municípios no zoom"
      : codes.length ? "Malha municipal indisponível" : "Sem municípios no recorte";
    status();
    draw();
  }

  async function loadLayers(version) {
    const [west, south, east, north] = viewBox();
    const query = new URLSearchParams({
      uf: national ? "BR" : uf.uf, produtos: [...selected].join(","), situacoes: [...activeStages].join(","),
      limites: [Math.max(-180, west), Math.max(-85, south), Math.min(180, east), Math.min(85, north)].join(","),
    });
    const controller = new AbortController();
    pending = controller;
    let received = 0, completed = false, unavailable = "";
    try {
      const response = await fetch("/api/mapa?" + query, {signal: controller.signal, headers: {Accept: "application/x-ndjson"}});
      if (!response.ok) throw new Error((await response.json()).erro);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (version !== requestVersion) return;
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop();
          for (const line of lines) {
            if (!line) continue;
            const batch = JSON.parse(line);
            if (batch.erro) throw new Error(batch.erro);
            if (batch.indisponiveis?.length) {
              unavailable = "Camadas sem acesso: " + batch.indisponiveis.map(layer =>
                [products.find(row => row.ordem === layer.produto)?.produto, stages[layer.situacao].label].filter(Boolean).join(" · ")).join(", ");
            }
            if (batch.feicoes?.length) {
              if (!received) replaceFeatures([]);
              received += batch.feicoes.length;
              addFeatures(batch.feicoes);
              queueDraw();
            }
            if (typeof batch.total === "number") completed = batch.total === received;
          }
          if (!completed && received) {
            layerStatus = label(received) + " feições carregadas…";
            status();
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!completed || buffer.trim()) throw new Error("O carregamento das feições foi interrompido.");
      if (!received) replaceFeatures([]);
      const count = received ? label(received) + (received === 1 ? " feição no recorte" : " feições no recorte") : "Sem feições no recorte";
      layerStatus = [count, unavailable].filter(Boolean).join(" · ");
    } catch (error) {
      if (version !== requestVersion) return;
      if (!received) replaceFeatures([]);
      layerStatus = [received ? label(received) + " feições recebidas" : "", error.message || "Não foi possível carregar as feições.", unavailable].filter(Boolean).join(" · ");
    } finally {
      if (!completed) controller.abort();
      if (pending === controller) pending = null;
      if (version === requestVersion) { status(); draw(); }
    }
  }

  function update() {
    draw();
    if (!camera) return;
    clearTimeout(timer);
    pending?.abort();
    const version = ++requestVersion;
    if (!mapVisible) return;
    loadMunicipalities();
    if (demo || !selected.size || !activeStages.size) {
      replaceFeatures([]);
      layerStatus = demo ? "Entre com a conta do CGGEO para consultar feições"
        : "Marque um produto e uma situação para ver as feições";
      status();
      draw();
      return;
    }
    layerStatus = "Carregando feições…";
    status();
    timer = setTimeout(() => loadLayers(version), 220);
  }

  function frame(geometry) {
    const [west, south, east, north] = bounds(geometry);
    const x0 = lonToX(west), x1 = lonToX(east);
    const y0 = latToY(north), y1 = latToY(south);
    const spanX = Math.max(1e-7, x1 - x0);
    const spanY = Math.max(1e-7, y1 - y0);
    const worldPx = Math.min((canvas.width - 36) / spanX, (canvas.height - 36) / spanY);
    return {mx: (x0 + x1) / 2, my: (y0 + y1) / 2, worldPx};
  }
  function fit() {
    if (!outline || !canvas.width || !canvas.height) return;
    base = frame(outline);
    const focus = national && country.find(item => item.code === focusCode);
    camera = focus ? frame(focus.geometry) : {...base};
    update();
  }

  function resize() {
    const width = Math.round(canvas.clientWidth), height = Math.round(canvas.clientHeight);
    if (!width || !height || (canvas.width === width && canvas.height === height)) return;
    canvas.width = width;
    canvas.height = height;
    fit();
  }
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    mapVisible = entry.isIntersecting;
    if (mapVisible) {
      if (!camera) fit(); else update();
    } else {
      clearTimeout(timer);
      requestVersion++;
      pending?.abort();
    }
  }, {rootMargin: "160px"}).observe(canvas);

  function zoom(factor, x = canvas.width / 2, y = canvas.height / 2) {
    if (!camera) return;
    const ax = camera.mx + (x - canvas.width / 2) / camera.worldPx;
    const ay = camera.my + (y - canvas.height / 2) / camera.worldPx;
    const maxWorldPx = Math.min(256 * Math.pow(2, 18), Math.max(base.worldPx * 180, 256 * Math.pow(2, 16)));
    camera.worldPx = Math.max(Math.max(256, base.worldPx * .75), Math.min(maxWorldPx, camera.worldPx * factor));
    camera.mx = Math.max(0.05, Math.min(0.95, ax - (x - canvas.width / 2) / camera.worldPx));
    camera.my = Math.max(0.05, Math.min(0.95, ay - (y - canvas.height / 2) / camera.worldPx));
    update();
  }
  canvas.addEventListener("wheel", event => {
    if (!camera) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.25 : .8, event.offsetX, event.offsetY);
  }, {passive: false});
  canvas.addEventListener("keydown", event => {
    if (["+", "=", "-"].includes(event.key)) {
      event.preventDefault();
      zoom(event.key === "-" ? 1 / 1.5 : 1.5);
    }
  });
  canvas.addEventListener("pointerdown", event => {
    if (!camera || event.button !== 0) return;
    drag = {pointer: event.pointerId, x: event.clientX, y: event.clientY, mx: camera.mx, my: camera.my, moved: false};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (drag?.pointer !== event.pointerId) return;
    const x = event.clientX - drag.x, y = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(x, y) < 5) return;
    drag.moved = true;
    camera.mx = Math.max(0.05, Math.min(0.95, drag.mx - x / camera.worldPx));
    camera.my = Math.max(0.05, Math.min(0.95, drag.my - y / camera.worldPx));
    draw();
  });
  canvas.addEventListener("pointerup", event => {
    if (drag?.pointer !== event.pointerId) return;
    if (drag.moved) update();
    else {
      showFeature(hitFeature(event.offsetX, event.offsetY));
      draw();
    }
    drag = null;
  });
  canvas.addEventListener("pointercancel", () => { if (drag?.moved) update(); drag = null; });
  document.getElementById(prefix + "-map-plus").addEventListener("click", () => zoom(1.55));
  document.getElementById(prefix + "-map-minus").addEventListener("click", () => zoom(1 / 1.55));
  function focus(code) {
    focusCode = code || null;
    replaceFeatures([]);
    showFeature(null);
    fit();
  }
  document.getElementById(prefix + "-map-reset").addEventListener("click", () => {
    if (national) {
      document.getElementById("national-focus").value = "";
      focus(null);
    } else fit();
  });

  return {
    setUF(row, measures, geometry, demonstration) {
      products = measures;
      const changed = uf?.uf !== row.uf || demo !== demonstration;
      const newOutline = outline !== geometry;
      uf = row;
      demo = demonstration;
      outline = geometry;
      if (changed) {
        clearTimeout(timer);
        requestVersion++;
        pending?.abort();
        camera = null;
        const hasData = item => [item.estimado, item.em_producao, item.produzido].some(value => value > 0);
        const first = products.find(item => item.ordem === 1 && hasData(item)) ||
          products.find(hasData) || products[0];
        selected = new Set(first ? [first.ordem] : []);
        municipalities = [];
        replaceFeatures([]);
        municipalGeneration++;
        showFeature(null);
      }
      if (changed || newOutline) {
        if (outline) fit();
        else draw();
      }
    },
    selected(product) {
      return selected.has(product);
    },
    selection() {
      return {products: [...selected], stages: [...activeStages]};
    },
    setNational(measures, geometries, demonstration) {
      products = measures;
      const changed = demo !== demonstration;
      demo = demonstration;
      if (countrySource !== geometries || changed) {
        countrySource = geometries;
        country = geometries.map(feature => ({
          code: String(feature.properties.codarea),
          geometry: feature.geometry,
          box: bounds(feature.geometry),
        }));
        outline = country.length ? {
          type: "MultiPolygon",
          coordinates: country.flatMap(({geometry}) =>
            geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates),
        } : null;
        if (!camera && !selected.size) {
          const first = products.find(item => item.ordem === 1) || products[0];
          if (first) selected.add(first.ordem);
        }
        fit();
      }
    },
    useSelection(selection) {
      selected = new Set(selection.products);
      activeStages.clear();
      selection.stages.forEach(stage => activeStages.add(stage));
      controls.querySelectorAll("input").forEach(input => { input.checked = activeStages.has(input.dataset.stage); });
      replaceFeatures([]);
      showFeature(null);
      update();
    },
    focus,
    select(product, checked) {
      if (checked) selected.add(product); else selected.delete(product);
      replaceFeatures(features.filter(feature => selected.has(feature.produto)));
      showFeature(null);
      update();
    },
  };
}

window.geoPNCMap = createGeoPNCMap("uf");
window.geoPNCBrasil = createGeoPNCMap("br", true);
