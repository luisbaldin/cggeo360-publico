(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  const intFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
  const dec2Fmt = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmtInt(v) { return v == null ? "—" : intFmt.format(Number(v)); }
  function fmtDec(v) { return v == null ? "—" : dec2Fmt.format(Number(v)); }
  function fmtPct(v) { return v == null ? "—" : dec2Fmt.format(Number(v)) + "%"; }
  function fmtCompact(v) {
    const n = Number(v || 0);
    if (n >= 1_000_000) return dec2Fmt.format(n / 1_000_000).replace(",00", "") + "M";
    if (n >= 10_000) return Math.round(n / 1_000) + "k";
    return fmtInt(n);
  }
  function fmtArea(m2) {
    const v = Number(m2 || 0);
    if (!v) return "—";
    if (v >= 10_000) return `${dec2Fmt.format(v / 10_000)} ha`;
    return `${intFmt.format(Math.round(v))} m²`;
  }

  const UFS_ALL = [
    "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO",
    "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR",
    "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
  ];

  const IBGE_TO_UF = {
    "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
    "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
    "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
    "41": "PR", "42": "SC", "43": "RS",
    "50": "MS", "51": "MT", "52": "GO", "53": "DF",
  };

  const STAGE_DEFS = [
    { key: "concluido", label: "5 - Concluído", color: "#21a454" },
    { key: "em_validacao", label: "3 - Em Validação", color: "#1357be" },
    { key: "em_producao", label: "2 - Em Produção", color: "#3989eb" },
    { key: "pendencia", label: "4 - Pendência", color: "#f5ac2b" },
    { key: "a_fazer", label: "1 - A Fazer", color: "#a7b5c8" },
  ];

  const PNC_STAGES = [
    { key: "publicado_km", label: "Publicado (km)", color: "#21a454" },
    { key: "em_producao_km", label: "Em Produção (km)", color: "#1357be" },
    { key: "estimado_km", label: "Estimado (km)", color: "#a7b5c8" },
  ];

  const FONTES_ORDER = [
    "Sem Sobreposição",
    "INCRA",
    "MMA",
    "ICMBio",
    "DNIT",
    "ANEEL/EPE",
    "FUNAI",
  ];

  const BRASIL_BOX = [-74.0, -33.8, -34.6, 5.4];

  let isDemo = false;
  let activeTab = "geral";
  let loadedGeral = false;
  let loadedDominial = false;
  let geralReq = null;
  let exclReq = null;
  let locMapReq = null;
  let regReq = null;
  let cityMapReq = null;

  let geralData = null;
  let exclData = null;
  let locMapData = null;
  let regData = null;
  let cityMapData = null;
  let allMunicipios = [];

  const viewState = {
    basemapId: "esri_gray",
    projMode: "Total",
    geralSearch: "",
    geralSortCol: "porcentagem_geral",
    geralSortDir: "desc",
    munSearch: "",
    munPageLimit: 120,
    locShowPolys: true,
    locShowPts: true,
    locShowUf: true,
    locShowSem: true,
    locShowOutros: true,
    locShowSpu: true,
    selectedLocMun: null,
    locScreenPts: [],
    locPolyHits: [],
    cmShowLimite: true,
    cmShowPncPub: true,
    cmShowPncProd: true,
    cmShowPncEst: true,
    cmShowQgOk: true,
    cmShowQgPend: true,
    cmShowIgOk: true,
    cmShowIgExec: true,
    selectedCmItem: null,
    cmScreenPts: [],
    cmPolyHits: [],
  };

  const exclFilters = {
    fontes: [],
    ufs: [],
    incluir_spu: false,
  };

  const regFilters = {
    uf: "",
    municipio: "",
  };

  let ufGeoPromise = null;
  let ufGeoList = [];
  const tileCache = new Map();
  let vbarTooltip = null;
  let locFetchTimer = null;

  function ensureTipEl() {
    if (!vbarTooltip) {
      vbarTooltip = document.createElement("div");
      vbarTooltip.className = "dom-vbar-tooltip";
      vbarTooltip.hidden = true;
      document.body.appendChild(vbarTooltip);
    }
    return vbarTooltip;
  }

  function showTip(ev, html) {
    const el = ensureTipEl();
    el.innerHTML = html;
    el.hidden = false;
    const pad = 14;
    const vw = window.innerWidth, vh = window.innerHeight;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    const r = el.getBoundingClientRect();
    if (x + r.width > vw - 8) x = Math.max(8, ev.clientX - r.width - pad);
    if (y + r.height > vh - 8) y = Math.max(8, ev.clientY - r.height - pad);
    el.style.left = x + "px";
    el.style.top = y + "px";
  }

  function hideTip() {
    if (vbarTooltip) vbarTooltip.hidden = true;
  }

  function setNotice(msg) {
    const el = $("dom-notice");
    if (!el) return;
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  function downloadCsv(filename, headers, rows) {
    const csvCell = v => {
      const s = String(v ?? "");
      return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      headers.map(csvCell).join(";"),
      ...rows.map(r => r.map(csvCell).join(";")),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
  }

  function ringBox(ring, box) {
    for (let i = 0; i < ring.length; i++) {
      const x = ring[i][0], y = ring[i][1];
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  }

  function geomBbox(geometry) {
    if (!geometry || !geometry.coordinates) return null;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    if (geometry.type === "Polygon") {
      geometry.coordinates.forEach(r => ringBox(r, box));
    } else if (geometry.type === "MultiPolygon") {
      geometry.coordinates.forEach(p => p.forEach(r => ringBox(r, box)));
    } else {
      return null;
    }
    return Number.isFinite(box[0]) ? box : null;
  }

  function loadBrasilUfs() {
    if (ufGeoPromise) return ufGeoPromise;
    ufGeoPromise = fetch("/brasil-ufs.geojson")
      .then(r => r.json())
      .then(fc => {
        ufGeoList = (fc.features || []).map(f => {
          const props = f.properties || {};
          const rawCode = String(props.codarea || props.CD_UF || props.codigo || "").slice(0, 2);
          const uf = String(props.sigla || props.SIGLA || IBGE_TO_UF[rawCode] || "").toUpperCase();
          const box = geomBbox(f.geometry) || BRASIL_BOX;
          return {
            uf,
            geometry: f.geometry,
            box,
            center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2],
          };
        }).filter(x => x.uf);
        return ufGeoList;
      })
      .catch(() => []);
    return ufGeoPromise;
  }

  // ---------- DEMO DATA ----------
  function buildDemoGeral() {
    const sit = UFS_ALL.map((uf, i) => {
      const qgPct = Math.max(4, Math.min(97, 94 - i * 3.4));
      const igPct = Math.max(1, Math.min(95, 92 - i * 3.6));
      const pncPub = Math.max(0, 48000 - i * 1700);
      const pncProd = 2500 + (i % 5) * 1400;
      const pncEst = 1200 + i * 950;
      const pncTot = pncPub + pncProd + pncEst;
      const pncPct = pncTot > 0 ? (100 * pncPub / pncTot) : 0;
      const qt = 900 + i * 140;
      const qh = Math.round(qt * (qgPct / 100));
      const it = qt;
      const ih = Math.round(it * (igPct / 100));
      const pg = Number(((qgPct + igPct + pncPct) / 3).toFixed(2));
      return {
        uf,
        qualificageo_homologados: qh,
        qualificageo_total: qt,
        qualificageo_porcentagem: Number(qgPct.toFixed(2)),
        imovelgeo_homologados: ih,
        imovelgeo_total: it,
        imovelgeo_porcentagem: Number(igPct.toFixed(2)),
        geopnc_publicado_km: Number(pncPub.toFixed(2)),
        geopnc_em_producao_km: Number(pncProd.toFixed(2)),
        geopnc_estimado_km: Number(pncEst.toFixed(2)),
        geopnc_total_km: Number(pncTot.toFixed(2)),
        geopnc_porcentagem: Number(pncPct.toFixed(2)),
        porcentagem_geral: pg,
      };
    }).sort((a, b) => b.porcentagem_geral - a.porcentagem_geral);

    const qgTot = sit.reduce((s, r) => s + r.qualificageo_total, 0);
    const qgHom = sit.reduce((s, r) => s + r.qualificageo_homologados, 0);
    const igTot = sit.reduce((s, r) => s + r.imovelgeo_total, 0);
    const igHom = sit.reduce((s, r) => s + r.imovelgeo_homologados, 0);
    const pncPub = sit.reduce((s, r) => s + r.geopnc_publicado_km, 0);
    const pncProd = sit.reduce((s, r) => s + r.geopnc_em_producao_km, 0);
    const pncEst = sit.reduce((s, r) => s + r.geopnc_estimado_km, 0);
    const pncTot = pncPub + pncProd + pncEst;
    const scoreQg = Number((100 * qgHom / qgTot).toFixed(2));
    const scoreIg = Number((100 * igHom / igTot).toFixed(2));
    const scorePnc = Number((100 * pncPub / pncTot).toFixed(2));

    return {
      score_geral: Number(((scoreQg + scoreIg + scorePnc) / 3).toFixed(2)),
      score_qualificageo: scoreQg,
      score_imovelgeo: scoreIg,
      score_geopnc: scorePnc,
      qg_hom: qgHom,
      qg_tot: qgTot,
      ig_hom: igHom,
      ig_tot: igTot,
      pnc_pub_km: Number(pncPub.toFixed(2)),
      pnc_prod_km: Number(pncProd.toFixed(2)),
      pnc_est_km: Number(pncEst.toFixed(2)),
      pnc_tot_km: Number(pncTot.toFixed(2)),
      situacao_geral: sit,
      qualificageo_uf: sit.map(r => ({
        uf: r.uf,
        concluido: r.qualificageo_homologados,
        pendencia: Math.round(r.qualificageo_total * 0.04),
        em_validacao: Math.round(r.qualificageo_total * 0.03),
        em_producao: Math.round(r.qualificageo_total * 0.06),
        a_fazer: Math.max(0, r.qualificageo_total - r.qualificageo_homologados - Math.round(r.qualificageo_total * 0.13)),
        total: r.qualificageo_total,
      })).sort((a, b) => b.total - a.total),
      imovelgeo_uf: sit.map(r => ({
        uf: r.uf,
        concluido: r.imovelgeo_homologados,
        pendencia: Math.round(r.imovelgeo_total * 0.02),
        em_validacao: Math.round(r.imovelgeo_total * 0.01),
        em_producao: Math.round(r.imovelgeo_total * 0.02),
        a_fazer: Math.max(0, r.imovelgeo_total - r.imovelgeo_homologados - Math.round(r.imovelgeo_total * 0.05)),
        total: r.imovelgeo_total,
      })).sort((a, b) => b.total - a.total),
      geopnc_uf: sit.map(r => ({
        uf: r.uf,
        publicado_km: r.geopnc_publicado_km,
        em_producao_km: r.geopnc_em_producao_km,
        estimado_km: r.geopnc_estimado_km,
        total_km: r.geopnc_total_km,
      })).sort((a, b) => b.total_km - a.total_km),
    };
  }

  function buildDemoExclusividade() {
    const sample = [
      { geocodigo: "2700201", municipio: "Anadia", uf: "AL", categorias: "INCRA | MMA", fontes: "INCRA Assentamento · MMA", requerimentos: 4, tem_spu: false, sem_sobreposicao: false, lat: -9.68, lon: -36.30 },
      { geocodigo: "2700805", municipio: "Belém", uf: "AL", categorias: "DNIT", fontes: "DNIT Faixa de Domínio", requerimentos: 2, tem_spu: false, sem_sobreposicao: false, lat: -9.57, lon: -36.49 },
      { geocodigo: "3106200", municipio: "Belo Horizonte", uf: "MG", categorias: "Sem Sobreposição", fontes: "Nenhuma sobreposição externa", requerimentos: 38, tem_spu: false, sem_sobreposicao: true, lat: -19.92, lon: -43.94 },
      { geocodigo: "1721000", municipio: "Palmas", uf: "TO", categorias: "INCRA | ANEEL/EPE", fontes: "INCRA · ANEEL/EPE", requerimentos: 19, tem_spu: true, sem_sobreposicao: false, lat: -10.18, lon: -48.33 },
      { geocodigo: "1501402", municipio: "Belém", uf: "PA", categorias: "FUNAI | ICMBio", fontes: "FUNAI · ICMBio", requerimentos: 52, tem_spu: true, sem_sobreposicao: false, lat: -1.45, lon: -48.49 },
      { geocodigo: "5208707", municipio: "Goiânia", uf: "GO", categorias: "Sem Sobreposição", fontes: "Nenhuma sobreposição externa", requerimentos: 12, tem_spu: false, sem_sobreposicao: true, lat: -16.68, lon: -49.26 },
    ];
    const filtered = sample.filter(m => {
      if (exclFilters.ufs.length && !exclFilters.ufs.includes(m.uf)) return false;
      if (!exclFilters.incluir_spu && m.tem_spu) return false;
      if (exclFilters.fontes.length) {
        const has = exclFilters.fontes.some(f => m.categorias.includes(f));
        if (!has) return false;
      }
      return true;
    });
    const ufMun = new Map(), ufReq = new Map();
    let reqTot = 0;
    for (const m of filtered) {
      reqTot += m.requerimentos;
      ufMun.set(m.uf, (ufMun.get(m.uf) || 0) + 1);
      ufReq.set(m.uf, (ufReq.get(m.uf) || 0) + m.requerimentos);
    }
    return {
      excl: {
        sem_interf_spu_outros: { qtd: 300, total_brasil: 5573, pct: 5.38 },
        outros_sem_spu: { qtd: 2196, total_brasil: 5573, pct: 39.4 },
        municipios_contab: { qtd: filtered.length, total_brasil: 5573, pct: Number((100 * filtered.length / 5573).toFixed(2)) },
        requerimentos_contab: { qtd: reqTot, total_brasil: 21771, pct: Number((100 * reqTot / 21771).toFixed(2)) },
        por_uf_municipios: [...ufMun.entries()].map(([uf, municipios]) => ({ uf, municipios })),
        por_uf_requerimentos: [...ufReq.entries()].map(([uf, requerimentos]) => ({ uf, requerimentos })),
        lista: filtered,
      },
      mapa: {
        total: filtered.length,
        tol: 0.015,
        clipped: false,
        municipios: filtered.map(m => {
          const d = 0.25;
          const coords = [[[m.lon - d, m.lat - d], [m.lon + d, m.lat - d], [m.lon + d, m.lat + d], [m.lon - d, m.lat + d], [m.lon - d, m.lat - d]]];
          return { ...m, geom: { type: "Polygon", coordinates: coords }, box: [m.lon - d, m.lat - d, m.lon + d, m.lat + d] };
        }),
      },
    };
  }

  function buildDemoRegional() {
    const cats = [
      "DNIT", "ANEEL/EPE", "INCRA", "FUNAI", "ICMBio", "MMA",
      "SPU \u2013 CIDI", "SPU \u2013 publicado", "SPU \u2013 em produ\u00e7\u00e3o",
      "SPU \u2013 estimativas", "SPU \u2013 ImovelGeo", "SPU \u2013 QualificaGeo",
    ];
    return {
      imovelgeo: { homologados: 5274, a_fazer: 57874, total: 63148, pct: 8.35 },
      qualificageo: { homologados: 21889, a_fazer: 41259, total: 63148, pct: 34.66 },
      geopnc: {
        produzido_km: 191785.27,
        publicado_km: 264422.93,
        estimado_km: 136972.10,
        total_km: 593180.30,
        pct: 44.58,
        lpm_produzido_km: 2800.67,
        lmeo_produzido_km: 188984.60,
        lpm_publicado_km: 38330.18,
        lmeo_publicado_km: 226092.75,
        lpm_estimado_km: 8824.89,
        lmeo_estimado_km: 128147.21,
      },
      requerimentos: 21771,
      sobreposicoes: cats.map((c, idx) => ({ categoria: c, presente: idx % 3 !== 2 })),
      municipios_lista: [
        { uf: "AL", municipio: "Anadia", geocodigo: "2700201" },
        { uf: "MG", municipio: "Belo Horizonte", geocodigo: "3106200" },
        { uf: "PA", municipio: "Belém", geocodigo: "1501402" },
        { uf: "TO", municipio: "Palmas", geocodigo: "1721000" },
      ],
    };
  }

  function buildDemoCidadeMapa(uf, mun) {
    const lon = -48.33, lat = -10.18, d = 0.16;
    const box = [lon - d, lat - d * 0.85, lon + d, lat + d * 0.85];
    return {
      cidade: {
        geocodigo: "1721000",
        municipio: mun || "Palmas",
        uf: uf || "TO",
        bbox: box,
        geom: { type: "Polygon", coordinates: [[[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]], [box[0], box[1]]]] },
      },
      geopnc_linhas: [
        { tipo: "lmeo", etapa: "publicado", geom: { type: "LineString", coordinates: [[lon - 0.12, lat - 0.05], [lon - 0.02, lat + 0.02], [lon + 0.10, lat + 0.07]] } },
        { tipo: "lpm", etapa: "producao", geom: { type: "LineString", coordinates: [[lon - 0.10, lat + 0.06], [lon + 0.02, lat - 0.01], [lon + 0.12, lat - 0.06]] } },
        { tipo: "lmeo", etapa: "estimado", geom: { type: "LineString", coordinates: [[lon - 0.08, lat - 0.09], [lon + 0.09, lat - 0.08]] } },
      ],
      qualifica: {
        total: 12, qualificados: 8, nao_qualificados: 4, exibidos: 12, amostrado: false,
        pontos: Array.from({ length: 12 }, (_, i) => ({
          rip: `DEMO-QG-${100 + i}`,
          qualificado: i < 8,
          st_status: i < 8 ? 5 : 2,
          precisao: i < 8 ? 58 : 30,
          fonte: "SPUNET",
          geoq: "usr_demo",
          lon: Number((lon + Math.cos(i * 0.8) * 0.06).toFixed(5)),
          lat: Number((lat + Math.sin(i * 0.8) * 0.05).toFixed(5)),
        })),
      },
      imovelgeo: {
        total: 3, concluidos: 2, em_execucao: 1,
        poligonos: [0, 1, 2].map(i => {
          const cx = lon + (i - 1) * 0.045, cy = lat + (i === 1 ? 0.03 : -0.02), r = 0.016;
          return {
            rip: `DEMO-IG-${200 + i}`,
            origem: i < 2 ? "base" : "execucao",
            st_status: i < 2 ? 4 : 3,
            concluido: i < 2,
            geoq: "usr_demo",
            area_m2: 125000 + i * 32000,
            box: [cx - r, cy - r, cx + r, cy + r],
            geom: { type: "Polygon", coordinates: [[[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r], [cx - r, cy - r]]] },
          };
        }),
      },
    };
  }

  // ---------- TAB 1: SITUAÇÃO GERAL ----------
  function renderHeroRing(container, pctVal) {
    if (!container) return;
    const pct = Math.max(0, Math.min(100, Number(pctVal || 0)));
    const r = 42, c = 2 * Math.PI * r;
    const off = c * (1 - pct / 100);
    container.innerHTML = `
      <svg viewBox="0 0 108 108" role="img" aria-label="Progresso Geral ${esc(fmtPct(pct))}">
        <defs>
          <linearGradient id="domHeroGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#1357be"/>
            <stop offset="100%" stop-color="#21a454"/>
          </linearGradient>
        </defs>
        <circle cx="54" cy="54" r="${r}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="10"/>
        <circle cx="54" cy="54" r="${r}" fill="none" stroke="url(#domHeroGrad)" stroke-width="10"
          stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"
          transform="rotate(-90 54 54)"/>
        <text x="54" y="51" text-anchor="middle" font-size="18" font-weight="800" fill="var(--ink)">${esc(fmtPct(pct))}</text>
        <text x="54" y="67" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--muted)">GERAL</text>
      </svg>`;
  }

  function renderScoreCard(container, pctVal, color, statsRows) {
    if (!container) return;
    const pct = Math.max(0, Math.min(100, Number(pctVal || 0)));
    const r = 41, c = 2 * Math.PI * r;
    const off = c * (1 - pct / 100);
    const statsHtml = (statsRows || []).map(([lbl, val]) =>
      `<div class="dom-score-stat"><span>${esc(lbl)}</span><strong>${esc(val)}</strong></div>`
    ).join("");
    container.innerHTML = `
      <div class="dom-score-donut">
        <svg viewBox="0 0 106 106" role="img" aria-label="${esc(fmtPct(pct))}">
          <circle cx="53" cy="53" r="${r}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="9.5"/>
          <circle cx="53" cy="53" r="${r}" fill="none" stroke="${esc(color)}" stroke-width="9.5"
            stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"
            transform="rotate(-90 53 53)"/>
          <text x="53" y="57" text-anchor="middle" font-size="18" font-weight="800" fill="var(--ink)">${esc(fmtPct(pct))}</text>
        </svg>
      </div>
      <div class="dom-score-stats">${statsHtml}</div>`;
  }

  function renderGeralTab() {
    if (!geralData) return;
    const pg = Number(geralData.score_geral || 0);
    renderHeroRing($("dom-hero-ring"), pg);
    if ($("dom-prog-geral-val")) $("dom-prog-geral-val").textContent = fmtPct(pg);
    if ($("dom-prog-geral-bar")) $("dom-prog-geral-bar").style.width = `${Math.min(100, Math.max(0, pg)).toFixed(2)}%`;
    if ($("dom-prog-geral-sub")) {
      $("dom-prog-geral-sub").textContent = "Média integrada dos 3 projetos (QualificaGEO + ImóvelGEO + GeoPNC) no universo SPUNET.";
    }
    if ($("dom-hero-pills")) {
      $("dom-hero-pills").innerHTML = `
        <span class="dom-hero-pill"><span class="swatch" style="--color:#1357be"></span>QualificaGEO ${esc(fmtPct(geralData.score_qualificageo))}</span>
        <span class="dom-hero-pill"><span class="swatch" style="--color:#21a454"></span>ImóvelGEO ${esc(fmtPct(geralData.score_imovelgeo))}</span>
        <span class="dom-hero-pill"><span class="swatch" style="--color:#0d7490"></span>GeoPNC ${esc(fmtPct(geralData.score_geopnc))}</span>`;
    }

    const qgTot = Number(geralData.qg_tot || 0), qgHom = Number(geralData.qg_hom || 0);
    renderScoreCard($("dom-gauge-qg"), geralData.score_qualificageo, "#1357be", [
      ["Concluídos", fmtInt(qgHom)],
      ["Restantes", fmtInt(Math.max(0, qgTot - qgHom))],
      ["Total", fmtInt(qgTot)],
    ]);

    const igTot = Number(geralData.ig_tot || 0), igHom = Number(geralData.ig_hom || 0);
    renderScoreCard($("dom-gauge-ig"), geralData.score_imovelgeo, "#21a454", [
      ["Concluídos", fmtInt(igHom)],
      ["Restantes", fmtInt(Math.max(0, igTot - igHom))],
      ["Total", fmtInt(igTot)],
    ]);

    renderScoreCard($("dom-gauge-pnc"), geralData.score_geopnc, "#0d7490", [
      ["Publicado", `${fmtDec(geralData.pnc_pub_km)} km`],
      ["Em Produção", `${fmtDec(geralData.pnc_prod_km)} km`],
      ["Estimado", `${fmtDec(geralData.pnc_est_km)} km`],
    ]);

    renderGeralTable();
  }

  function renderGeralTable() {
    const box = $("dom-geral-table");
    if (!box || !geralData) return;
    const term = viewState.geralSearch.trim().toLowerCase();
    let rows = (geralData.situacao_geral || []).filter(r => !term || r.uf.toLowerCase().includes(term));
    const col = viewState.geralSortCol;
    const mul = viewState.geralSortDir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      if (col === "uf") return a.uf.localeCompare(b.uf) * mul;
      return ((Number(a[col]) || 0) - (Number(b[col]) || 0)) * mul || a.uf.localeCompare(b.uf);
    });

    if (!rows.length) {
      box.innerHTML = '<p class="empty">Nenhuma UF encontrada.</p>';
      return;
    }

    const subCols = [
      { key: "qualificageo_homologados", label: "Concluído", cls: "num dom-grp-start" },
      { key: "qualificageo_total", label: "Total", cls: "num" },
      { key: "qualificageo_porcentagem", label: "Progresso", cls: "" },
      { key: "imovelgeo_homologados", label: "Concluído", cls: "num dom-grp-start" },
      { key: "imovelgeo_total", label: "Total", cls: "num" },
      { key: "imovelgeo_porcentagem", label: "Progresso", cls: "" },
      { key: "geopnc_publicado_km", label: "Publicado", cls: "num dom-grp-start" },
      { key: "geopnc_total_km", label: "Total (km)", cls: "num" },
      { key: "geopnc_porcentagem", label: "Progresso", cls: "" },
    ];
    const sortMark = k => (viewState.geralSortCol === k ? (viewState.geralSortDir === "asc" ? " ▲" : " ▼") : "");
    const barTier = pct => (pct >= 75 ? "dom-bar-high" : (pct >= 30 ? "dom-bar-mid" : "dom-bar-low"));
    const rowTier = pct => (pct >= 75 ? "dom-row-high" : (pct >= 30 ? "dom-row-mid" : "dom-row-low"));

    box.innerHTML = `
      <table class="dom-table dom-geral-tbl">
        <thead>
          <tr>
            <th rowspan="2" class="dom-sort dom-col-uf" data-dom-gsort="uf">UF${sortMark("uf")}</th>
            <th colspan="3" class="dom-th-grp dom-th-grp-qg dom-grp-start">QualificaGEO</th>
            <th colspan="3" class="dom-th-grp dom-th-grp-ig dom-grp-start">ImóvelGEO</th>
            <th colspan="3" class="dom-th-grp dom-th-grp-pnc dom-grp-start">GeoPNC (LPM + LMEO)</th>
            <th rowspan="2" class="dom-sort dom-col-geral dom-grp-start" data-dom-gsort="porcentagem_geral">Geral${sortMark("porcentagem_geral")}</th>
          </tr>
          <tr>
            ${subCols.map(c =>
              `<th class="dom-sort ${c.cls}" data-dom-gsort="${esc(c.key)}">${esc(c.label)}${sortMark(c.key)}</th>`
            ).join("")}
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => {
            const qgP = Number(r.qualificageo_porcentagem || 0);
            const igP = Number(r.imovelgeo_porcentagem || 0);
            const pncP = Number(r.geopnc_porcentagem || 0);
            const gP = Number(r.porcentagem_geral || 0);
            return `<tr class="dom-uf-row ${rowTier(gP)}" data-dom-uf-jump="${esc(r.uf)}" title="Abrir Ficha Situacional de ${esc(r.uf)}">
              <td class="dom-col-uf"><strong>${esc(r.uf)}</strong></td>
              <td class="num dom-grp-start">${esc(fmtInt(r.qualificageo_homologados))}</td>
              <td class="num">${esc(fmtInt(r.qualificageo_total))}</td>
              <td><div class="dom-cell-bar ${barTier(qgP)}"><strong>${esc(fmtPct(qgP))}</strong><span><i style="width:${Math.min(100, qgP)}%"></i></span></div></td>
              <td class="num dom-grp-start">${esc(fmtInt(r.imovelgeo_homologados))}</td>
              <td class="num">${esc(fmtInt(r.imovelgeo_total))}</td>
              <td><div class="dom-cell-bar ${barTier(igP)}"><strong>${esc(fmtPct(igP))}</strong><span><i style="width:${Math.min(100, igP)}%"></i></span></div></td>
              <td class="num dom-grp-start">${esc(fmtDec(r.geopnc_publicado_km))}</td>
              <td class="num">${esc(fmtDec(r.geopnc_total_km))}</td>
              <td><div class="dom-cell-bar ${barTier(pncP)}"><strong>${esc(fmtPct(pncP))}</strong><span><i style="width:${Math.min(100, pncP)}%"></i></span></div></td>
              <td class="dom-grp-start"><div class="dom-cell-bar ${barTier(gP)}"><strong>${esc(fmtPct(gP))}</strong><span><i style="width:${Math.min(100, gP)}%"></i></span></div></td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>`;

    box.querySelectorAll("[data-dom-gsort]").forEach(th => {
      th.addEventListener("click", () => {
        const k = th.dataset.domGsort;
        if (viewState.geralSortCol === k) {
          viewState.geralSortDir = viewState.geralSortDir === "asc" ? "desc" : "asc";
        } else {
          viewState.geralSortCol = k;
          viewState.geralSortDir = k === "uf" ? "asc" : "desc";
        }
        renderGeralTable();
      });
    });

    box.querySelectorAll("[data-dom-uf-jump]").forEach(tr => {
      tr.addEventListener("click", () => jumpToRegional(tr.dataset.domUfJump, ""));
    });
  }

  // ---------- TAB 2: SITUAÇÃO POR PROJETO ----------
  function renderStackedProjectChart(container, tableBox, rows) {
    if (!container) return;
    if (!rows || !rows.length) {
      container.innerHTML = '<p class="empty">Sem dados para exibir.</p>';
      if (tableBox) tableBox.innerHTML = "";
      return;
    }
    const isPct = viewState.projMode === "Porcentagem";
    const maxTot = isPct ? 100 : Math.max(1, ...rows.map(r => Number(r.total || 0)));
    const stackBottomFirst = [...STAGE_DEFS].reverse();

    container.innerHTML = `
      <div class="dom-vbar-grid" style="--cols:${rows.length}">
        ${rows.map((r, idx) => {
          const tot = Math.max(0, Number(r.total || 0));
          const colHeightPct = isPct ? 100 : (tot / maxTot) * 100;
          const topLabel = isPct ? (tot > 0 ? Math.round((r.concluido / tot) * 100) + "%" : "0%") : fmtCompact(tot);
          const segsHtml = stackBottomFirst.map(st => {
            const v = Number(r[st.key] || 0);
            if (v <= 0 || tot <= 0) return "";
            const share = (v / tot) * colHeightPct;
            return `<div class="dom-vbar-seg" style="height:${Math.max(0.8, share).toFixed(2)}%;background:${st.color}"></div>`;
          }).join("");
          return `<div class="dom-vbar-col" data-vbar-idx="${idx}" title="Clique para ver Análise Regional de ${esc(r.uf)}">
            <span class="dom-vbar-top">${esc(topLabel)}</span>
            <div class="dom-vbar-track">${segsHtml}</div>
            <span class="dom-vbar-uf">${esc(r.uf)}</span>
          </div>`;
        }).join("")}
      </div>`;

    container.querySelectorAll("[data-vbar-idx]").forEach(colEl => {
      const r = rows[Number(colEl.dataset.vbarIdx)];
      colEl.addEventListener("mouseenter", ev => {
        const lines = STAGE_DEFS.map(st => {
          const v = Number(r[st.key] || 0);
          const pct = r.total > 0 ? (v / r.total) * 100 : 0;
          return `<div class="dom-vbar-tip-row"><span><span class="swatch" style="--color:${st.color};margin-right:6px"></span>${esc(st.label)}</span><strong>${esc(isPct ? fmtPct(pct) : `${fmtInt(v)} (${fmtPct(pct)})`)}</strong></div>`;
        }).join("");
        showTip(ev, `<strong>${esc(r.uf)} · Total: ${esc(fmtInt(r.total))}</strong>${lines}`);
      });
      colEl.addEventListener("mousemove", ev => showTip(ev, ensureTipEl().innerHTML));
      colEl.addEventListener("mouseleave", hideTip);
      colEl.addEventListener("click", () => {
        hideTip();
        if (UFS_ALL.includes(r.uf)) jumpToRegional(r.uf, "");
      });
    });

    if (tableBox) {
      tableBox.innerHTML = `
        <table>
          <thead><tr><th>UF</th><th class="num">5 · Concluído</th><th class="num">4 · Pendência</th><th class="num">3 · Em Validação</th><th class="num">2 · Em Produção</th><th class="num">1 · A Fazer</th><th class="num">Total</th></tr></thead>
          <tbody>${rows.map(r => {
            const c = k => isPct ? fmtPct(r.total > 0 ? (r[k] / r.total) * 100 : 0) : fmtInt(r[k]);
            return `<tr>
              <td><strong>${esc(r.uf)}</strong></td>
              <td class="num">${esc(c("concluido"))}</td>
              <td class="num">${esc(c("pendencia"))}</td>
              <td class="num">${esc(c("em_validacao"))}</td>
              <td class="num">${esc(c("em_producao"))}</td>
              <td class="num">${esc(c("a_fazer"))}</td>
              <td class="num"><strong>${esc(fmtInt(r.total))}</strong></td>
            </tr>`;
          }).join("")}</tbody>
        </table>`;
    }
  }

  function renderPncChart(container, tableBox, rows) {
    if (!container) return;
    if (!rows || !rows.length) {
      container.innerHTML = '<p class="empty">Sem dados do GeoPNC.</p>';
      if (tableBox) tableBox.innerHTML = "";
      return;
    }
    const isPct = viewState.projMode === "Porcentagem";
    const normRows = rows.map(r => {
      const pub = Number(r.publicado_km || 0);
      const prod = Number(r.em_producao_km || 0);
      const est = Number(r.estimado_km || 0);
      const tot = Number(r.total_km || 0) || (pub + prod + est);
      return { uf: r.uf, publicado_km: pub, em_producao_km: prod, estimado_km: est, total_km: tot };
    });
    const maxTot = isPct ? 100 : Math.max(1, ...normRows.map(r => r.total_km));
    const stackBottomFirst = [...PNC_STAGES].reverse(); // Estimado bottom -> Em Produção -> Publicado top

    container.innerHTML = `
      <div class="dom-vbar-grid" style="--cols:${normRows.length}">
        ${normRows.map((r, idx) => {
          const tot = Math.max(0, r.total_km);
          const colHeightPct = isPct ? 100 : (tot / maxTot) * 100;
          const topLabel = isPct ? (tot > 0 ? Math.round((r.publicado_km / tot) * 100) + "%" : "0%") : fmtCompact(Math.round(tot));
          const segsHtml = stackBottomFirst.map(st => {
            const v = Number(r[st.key] || 0);
            if (v <= 0 || tot <= 0) return "";
            const share = (v / tot) * colHeightPct;
            return `<div class="dom-vbar-seg" style="height:${Math.max(0.8, share).toFixed(2)}%;background:${st.color}"></div>`;
          }).join("");
          return `<div class="dom-vbar-col" data-pnc-idx="${idx}" title="Clique para ver Análise Regional de ${esc(r.uf)}">
            <span class="dom-vbar-top">${esc(topLabel)}</span>
            <div class="dom-vbar-track">${segsHtml}</div>
            <span class="dom-vbar-uf">${esc(r.uf)}</span>
          </div>`;
        }).join("")}
      </div>`;

    container.querySelectorAll("[data-pnc-idx]").forEach(colEl => {
      const r = normRows[Number(colEl.dataset.pncIdx)];
      colEl.addEventListener("mouseenter", ev => {
        const lines = PNC_STAGES.map(st => {
          const v = Number(r[st.key] || 0);
          const pct = r.total_km > 0 ? (v / r.total_km) * 100 : 0;
          return `<div class="dom-vbar-tip-row"><span><span class="swatch" style="--color:${st.color};margin-right:6px"></span>${esc(st.label)}</span><strong>${esc(isPct ? fmtPct(pct) : `${fmtDec(v)} km (${fmtPct(pct)})`)}</strong></div>`;
        }).join("");
        showTip(ev, `<strong>GeoPNC · ${esc(r.uf)} · Total: ${esc(fmtDec(r.total_km))} km</strong>${lines}`);
      });
      colEl.addEventListener("mousemove", ev => showTip(ev, ensureTipEl().innerHTML));
      colEl.addEventListener("mouseleave", hideTip);
      colEl.addEventListener("click", () => {
        hideTip();
        if (UFS_ALL.includes(r.uf)) jumpToRegional(r.uf, "");
      });
    });

    if (tableBox) {
      tableBox.innerHTML = `
        <table>
          <thead><tr><th>UF</th><th class="num">Publicado (km)</th><th class="num">Em Produção (km)</th><th class="num">Estimado (km)</th><th class="num">Total (km)</th></tr></thead>
          <tbody>${normRows.map(r => {
            const c = v => isPct ? fmtPct(r.total_km > 0 ? (v / r.total_km) * 100 : 0) : fmtDec(v);
            return `<tr>
              <td><strong>${esc(r.uf)}</strong></td>
              <td class="num">${esc(c(r.publicado_km))}</td>
              <td class="num">${esc(c(r.em_producao_km))}</td>
              <td class="num">${esc(c(r.estimado_km))}</td>
              <td class="num"><strong>${esc(fmtDec(r.total_km))}</strong></td>
            </tr>`;
          }).join("")}</tbody>
        </table>`;
    }
  }

  function renderProjetosTab() {
    if (!geralData) return;
    if ($("dom-proj-mode-total")) {
      const t = viewState.projMode === "Total";
      $("dom-proj-mode-total").classList.toggle("active", t);
      $("dom-proj-mode-total").setAttribute("aria-pressed", String(t));
      $("dom-proj-mode-pct").classList.toggle("active", !t);
      $("dom-proj-mode-pct").setAttribute("aria-pressed", String(!t));
    }
    renderStackedProjectChart($("dom-proj-qg-chart"), $("dom-proj-qg-table"), geralData.qualificageo_uf);
    renderStackedProjectChart($("dom-proj-ig-chart"), $("dom-proj-ig-table"), geralData.imovelgeo_uf);
    renderPncChart($("dom-proj-pnc-chart"), $("dom-proj-pnc-table"), geralData.geopnc_uf);
  }

  // ---------- CANVAS MAPS ENGINE ----------
  function createSimpleMap(canvas, renderCb, hoverCb, clickCb, opts = {}) {
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    const state = { camera: null, scheduled: false, drag: null, hits: [], wheelTimer: null };
    const provider = () => (typeof BASEMAPS !== "undefined"
      ? (BASEMAPS.find(b => b.id === viewState.basemapId) || BASEMAPS[0])
      : { id: "none", dark: false, maxZoom: 18, url: null });

    function fitBox(box, pad = 0.9) {
      if (!canvas.width || !canvas.height || !box) return;
      const x1 = lonToX(box[0]), x2 = lonToX(box[2]);
      const y1 = latToY(box[3]), y2 = latToY(box[1]);
      const worldPx = Math.min(canvas.width / Math.max(0.0002, x2 - x1), canvas.height / Math.max(0.0002, y2 - y1)) * pad;
      state.camera = { mx: (x1 + x2) / 2, my: (y1 + y2) / 2, worldPx };
      queueDraw();
    }
    function fitBrasil() { fitBox(BRASIL_BOX, 0.92); }
    function getBounds() {
      if (!state.camera || !canvas.width || !canvas.height) return BRASIL_BOX;
      const halfW = (canvas.width / 2) / state.camera.worldPx;
      const halfH = (canvas.height / 2) / state.camera.worldPx;
      return [
        xToLon(state.camera.mx - halfW),
        yToLat(state.camera.my + halfH),
        xToLon(state.camera.mx + halfW),
        yToLat(state.camera.my - halfH),
      ];
    }
    function getZoom() { return state.camera ? Math.log2(state.camera.worldPx / 256) : 3.5; }
    function resize() {
      const wrap = canvas.parentElement;
      if (!wrap || wrap.clientWidth <= 0 || wrap.clientHeight <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.min(4096, Math.round(wrap.clientWidth * dpr));
      const ch = Math.min(4096, Math.round(wrap.clientHeight * dpr));
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      if (!state.camera) fitBrasil();
      else queueDraw();
    }
    function project(lon, lat) {
      return [
        (lonToX(lon) - state.camera.mx) * state.camera.worldPx + canvas.width / 2,
        (latToY(lat) - state.camera.my) * state.camera.worldPx + canvas.height / 2,
      ];
    }
    function geomToPath(geometry) {
      const path = new Path2D();
      if (!geometry || !geometry.coordinates) return path;
      const add = coords => {
        for (let i = 0; i < coords.length; i++) {
          const [px, py] = project(coords[i][0], coords[i][1]);
          if (i === 0) path.moveTo(px, py);
          else path.lineTo(px, py);
        }
        path.closePath();
      };
      if (geometry.type === "Polygon") geometry.coordinates.forEach(add);
      else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach(p => p.forEach(add));
      return path;
    }
    function lineGeomToPath(geometry) {
      const path = new Path2D();
      if (!geometry || !geometry.coordinates) return path;
      const addLine = coords => {
        for (let i = 0; i < coords.length; i++) {
          const [px, py] = project(coords[i][0], coords[i][1]);
          if (i === 0) path.moveTo(px, py);
          else path.lineTo(px, py);
        }
      };
      if (geometry.type === "LineString") {
        addLine(geometry.coordinates);
      } else if (geometry.type === "MultiLineString") {
        geometry.coordinates.forEach(addLine);
      } else if (geometry.type === "GeometryCollection" && Array.isArray(geometry.geometries)) {
        for (const g of geometry.geometries) {
          if (g.type === "LineString") addLine(g.coordinates);
          else if (g.type === "MultiLineString") g.coordinates.forEach(addLine);
        }
      }
      return path;
    }
    function drawBasemap() {
      const prov = provider();
      ctx.fillStyle = prov.dark ? "#1e2630" : "#eaf3fb";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!prov.url || !state.camera) return;
      const z = Math.max(0, Math.min(prov.maxZoom || 18, Math.round(Math.log2(state.camera.worldPx / 256))));
      const n = 1 << z, tileSize = state.camera.worldPx / n;
      const ox = canvas.width / 2 - state.camera.mx * state.camera.worldPx;
      const oy = canvas.height / 2 - state.camera.my * state.camera.worldPx;
      for (let ty = Math.max(0, Math.floor(-oy / tileSize)); ty <= Math.min(n - 1, Math.floor((canvas.height - oy) / tileSize)); ty++) {
        for (let tx = Math.max(0, Math.floor(-ox / tileSize)); tx <= Math.min(n - 1, Math.floor((canvas.width - ox) / tileSize)); tx++) {
          const key = `${prov.id}/${z}/${tx}/${ty}`;
          let entry = tileCache.get(key);
          if (!entry) {
            if (tileCache.size >= 400) tileCache.delete(tileCache.keys().next().value);
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.referrerPolicy = "origin";
            entry = { img, ready: false };
            img.onload = () => { entry.ready = true; queueDraw(); };
            img.onerror = () => { if (img.crossOrigin) { img.crossOrigin = null; img.removeAttribute("crossorigin"); img.src = prov.url(z, tx, ty); } };
            img.src = prov.url(z, tx, ty);
            tileCache.set(key, entry);
          }
          if (entry.ready) ctx.drawImage(entry.img, ox + tx * tileSize, oy + ty * tileSize, tileSize + 0.5, tileSize + 0.5);
        }
      }
    }
    function draw() {
      if (!canvas.width || !canvas.height) return;
      if (!state.camera) { fitBrasil(); return; }
      drawBasemap();
      state.hits = [];
      renderCb(ctx, { canvas, project, geomToPath, lineGeomToPath, hits: state.hits, dark: Boolean(provider().dark), zoom: getZoom() });
    }
    function queueDraw() {
      if (state.scheduled) return;
      state.scheduled = true;
      requestAnimationFrame(() => { state.scheduled = false; draw(); });
    }
    function canvasXY(ev) {
      const rect = canvas.getBoundingClientRect();
      return [
        (ev.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
        (ev.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
      ];
    }
    function pick(ev) {
      const [x, y] = canvasXY(ev);
      if (opts.pickExtra) {
        const extra = opts.pickExtra(x, y, canvas);
        if (extra) return extra;
      }
      for (let i = state.hits.length - 1; i >= 0; i--) {
        if (ctx.isPointInPath(state.hits[i].path, x, y, "evenodd")) return state.hits[i].item;
      }
      return null;
    }

    canvas.addEventListener("pointerdown", ev => {
      if (!state.camera || ev.button !== 0) return;
      canvas.setPointerCapture(ev.pointerId);
      canvas.classList.add("dragging");
      state.drag = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, mx0: state.camera.mx, my0: state.camera.my, moved: false };
    });
    canvas.addEventListener("pointermove", ev => {
      if (state.drag && state.drag.id === ev.pointerId && state.camera) {
        const dx = ev.clientX - state.drag.x0, dy = ev.clientY - state.drag.y0;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) state.drag.moved = true;
        const sc = canvas.width / Math.max(1, canvas.clientWidth);
        state.camera.mx = Math.max(0.05, Math.min(0.95, state.drag.mx0 - (dx * sc) / state.camera.worldPx));
        state.camera.my = Math.max(0.05, Math.min(0.95, state.drag.my0 - (dy * sc) / state.camera.worldPx));
        queueDraw();
        return;
      }
      const item = pick(ev);
      canvas.style.cursor = item ? "pointer" : "grab";
      hoverCb?.(item, ev);
    });
    const endDrag = ev => {
      if (!state.drag || state.drag.id !== ev.pointerId) return;
      const moved = state.drag.moved;
      state.drag = null;
      canvas.classList.remove("dragging");
      if (moved) opts.onViewChange?.();
      else clickCb?.(pick(ev));
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("pointerleave", () => { hideTip(); opts.onLeave?.(); });
    canvas.addEventListener("wheel", ev => {
      if (!state.camera) return;
      ev.preventDefault();
      const [px, py] = canvasXY(ev);
      const wx = state.camera.mx + (px - canvas.width / 2) / state.camera.worldPx;
      const wy = state.camera.my + (py - canvas.height / 2) / state.camera.worldPx;
      const factor = ev.deltaY < 0 ? 1.24 : 1 / 1.24;
      const nw = Math.max(canvas.width * 0.85, Math.min(256 * (1 << 18), state.camera.worldPx * factor));
      state.camera.worldPx = nw;
      state.camera.mx = wx - (px - canvas.width / 2) / nw;
      state.camera.my = wy - (py - canvas.height / 2) / nw;
      queueDraw();
      if (opts.onViewChange) {
        clearTimeout(state.wheelTimer);
        state.wheelTimer = setTimeout(() => opts.onViewChange(), 280);
      }
    }, { passive: false });

    new ResizeObserver(resize).observe(canvas.parentElement);
    return { resize, queueDraw, fitBrasil, fitBox, getBounds, getZoom };
  }

  function drawHaloLabel(ctx, txt, x, y, fontPx, darkBg) {
    ctx.font = `700 ${fontPx}px "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(2.5, fontPx * 0.28);
    ctx.strokeStyle = darkBg ? "rgba(15, 23, 42, 0.85)" : "rgba(255, 255, 255, 0.92)";
    ctx.strokeText(txt, x, y);
    ctx.fillStyle = darkBg ? "#f8fafc" : "#0f172a";
    ctx.fillText(txt, x, y);
  }

  function interpWarm(t, alpha = 0.86) {
    const c = Math.max(0, Math.min(1, t));
    const r = Math.round(253 + (194 - 253) * c);
    const g = Math.round(237 + (65 - 237) * c);
    const b = Math.round(216 + (12 - 216) * c);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function interpIndigo(t, alpha = 0.86) {
    const c = Math.max(0, Math.min(1, t));
    const r = Math.round(224 + (30 - 224) * c);
    const g = Math.round(231 + (58 - 231) * c);
    const b = Math.round(255 + (138 - 255) * c);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function locCategoryVisible(m) {
    if (m.sem_sobreposicao) return viewState.locShowSem;
    if (!m.tem_spu) return viewState.locShowOutros;
    return viewState.locShowSpu;
  }

  let mapMunUf = null;
  let mapReqUf = null;
  let mapLoc = null;
  let mapCity = null;

  function ensureMaps() {
    let hoverMunUf = "";
    let hoverReqUf = "";

    if (!mapMunUf && $("dom-map-mun-uf")) {
      mapMunUf = createSimpleMap(
        $("dom-map-mun-uf"),
        (ctx, h) => {
          const rows = exclData?.por_uf_municipios || [];
          const valMap = new Map(rows.map(r => [r.uf, Number(r.municipios || 0)]));
          const maxV = Math.max(1, ...rows.map(r => Number(r.municipios || 0)));
          const dpr = h.canvas.width / Math.max(1, h.canvas.clientWidth);

          for (const item of ufGeoList) {
            const v = valMap.get(item.uf) || 0;
            const path = h.geomToPath(item.geometry);
            const isSel = exclFilters.ufs.includes(item.uf);
            const isHover = hoverMunUf === item.uf;
            ctx.fillStyle = exclFilters.ufs.length && !isSel
              ? (h.dark ? "rgba(71,85,105,0.22)" : "rgba(148,163,184,0.24)")
              : (v > 0 ? interpWarm(Math.sqrt(v / maxV), 0.86) : (h.dark ? "rgba(51,65,85,0.25)" : "rgba(226,232,240,0.45)"));
            ctx.fill(path, "evenodd");
            ctx.strokeStyle = isSel ? (h.dark ? "#93c5fd" : "#07336e") : (isHover ? (h.dark ? "#fff" : "#0f172a") : (h.dark ? "rgba(226,232,240,0.45)" : "rgba(15,23,42,0.34)"));
            ctx.lineWidth = (isSel ? 2.4 : (isHover ? 1.9 : 0.9)) * dpr;
            ctx.stroke(path);
            h.hits.push({ path, item: { uf: item.uf, val: v } });
          }
          for (const item of ufGeoList) {
            const v = valMap.get(item.uf) || 0;
            if (exclFilters.ufs.length && !exclFilters.ufs.includes(item.uf)) continue;
            const [cx, cy] = h.project(item.center[0], item.center[1]);
            const [x1, y1] = h.project(item.box[0], item.box[3]);
            const [x2, y2] = h.project(item.box[2], item.box[1]);
            const bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
            drawHaloLabel(ctx, item.uf, cx, cy - (bw >= 36 * dpr && bh >= 28 * dpr && v > 0 ? 5 * dpr : 0), Math.round(9 * dpr), h.dark);
            if (v > 0 && bw >= 36 * dpr && bh >= 28 * dpr) {
              drawHaloLabel(ctx, fmtInt(v), cx, cy + 7 * dpr, Math.round(8 * dpr), h.dark);
            }
          }
          if ($("dom-map-mun-uf-status")) {
            $("dom-map-mun-uf-status").textContent = exclFilters.ufs.length ? `UFs: ${exclFilters.ufs.join(", ")}` : `${fmtInt(exclData?.municipios_contab?.qtd || 0)} municípios`;
          }
          if ($("dom-map-mun-uf-legend")) {
            $("dom-map-mun-uf-legend").innerHTML = `<strong>Municípios contabilizados</strong><div class="ideia-map-legend-scale"><span>0</span><span class="ideia-map-legend-bar" style="background:linear-gradient(90deg,#fdedd8,#c2410c)"></span><span>${esc(fmtInt(maxV))}</span></div>`;
          }
        },
        (hit, ev) => {
          const nxt = hit ? hit.uf : "";
          if (hoverMunUf !== nxt) { hoverMunUf = nxt; mapMunUf?.queueDraw(); }
          if (!hit) { hideTip(); return; }
          showTip(ev, `<strong>${esc(hit.uf)}</strong><br>Municípios contabilizados: <strong>${esc(fmtInt(hit.val))}</strong>`);
        },
        hit => { if (hit) toggleExclUf(hit.uf); },
        { onLeave: () => { if (hoverMunUf) { hoverMunUf = ""; mapMunUf?.queueDraw(); } } }
      );
    }

    if (!mapReqUf && $("dom-map-req-uf")) {
      mapReqUf = createSimpleMap(
        $("dom-map-req-uf"),
        (ctx, h) => {
          const rows = exclData?.por_uf_requerimentos || [];
          const valMap = new Map(rows.map(r => [r.uf, Number(r.requerimentos || 0)]));
          const maxV = Math.max(1, ...rows.map(r => Number(r.requerimentos || 0)));
          const dpr = h.canvas.width / Math.max(1, h.canvas.clientWidth);

          for (const item of ufGeoList) {
            const v = valMap.get(item.uf) || 0;
            const path = h.geomToPath(item.geometry);
            const isSel = exclFilters.ufs.includes(item.uf);
            const isHover = hoverReqUf === item.uf;
            ctx.fillStyle = exclFilters.ufs.length && !isSel
              ? (h.dark ? "rgba(71,85,105,0.22)" : "rgba(148,163,184,0.24)")
              : (v > 0 ? interpIndigo(Math.sqrt(v / maxV), 0.86) : (h.dark ? "rgba(51,65,85,0.25)" : "rgba(226,232,240,0.45)"));
            ctx.fill(path, "evenodd");
            ctx.strokeStyle = isSel ? (h.dark ? "#93c5fd" : "#07336e") : (isHover ? (h.dark ? "#fff" : "#0f172a") : (h.dark ? "rgba(226,232,240,0.45)" : "rgba(15,23,42,0.34)"));
            ctx.lineWidth = (isSel ? 2.4 : (isHover ? 1.9 : 0.9)) * dpr;
            ctx.stroke(path);
            h.hits.push({ path, item: { uf: item.uf, val: v } });
          }
          for (const item of ufGeoList) {
            const v = valMap.get(item.uf) || 0;
            if (exclFilters.ufs.length && !exclFilters.ufs.includes(item.uf)) continue;
            const [cx, cy] = h.project(item.center[0], item.center[1]);
            const [x1, y1] = h.project(item.box[0], item.box[3]);
            const [x2, y2] = h.project(item.box[2], item.box[1]);
            const bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
            drawHaloLabel(ctx, item.uf, cx, cy - (bw >= 36 * dpr && bh >= 28 * dpr && v > 0 ? 5 * dpr : 0), Math.round(9 * dpr), h.dark);
            if (v > 0 && bw >= 36 * dpr && bh >= 28 * dpr) {
              drawHaloLabel(ctx, fmtCompact(v), cx, cy + 7 * dpr, Math.round(8 * dpr), h.dark);
            }
          }
          if ($("dom-map-req-uf-status")) {
            $("dom-map-req-uf-status").textContent = exclFilters.ufs.length ? `UFs: ${exclFilters.ufs.join(", ")}` : `${fmtInt(exclData?.requerimentos_contab?.qtd || 0)} requerimentos`;
          }
          if ($("dom-map-req-uf-legend")) {
            $("dom-map-req-uf-legend").innerHTML = `<strong>Requerimentos contabilizados</strong><div class="ideia-map-legend-scale"><span>0</span><span class="ideia-map-legend-bar" style="background:linear-gradient(90deg,#e0e7ff,#1e3a8a)"></span><span>${esc(fmtInt(maxV))}</span></div>`;
          }
        },
        (hit, ev) => {
          const nxt = hit ? hit.uf : "";
          if (hoverReqUf !== nxt) { hoverReqUf = nxt; mapReqUf?.queueDraw(); }
          if (!hit) { hideTip(); return; }
          showTip(ev, `<strong>${esc(hit.uf)}</strong><br>Requerimentos contabilizados: <strong>${esc(fmtInt(hit.val))}</strong>`);
        },
        hit => { if (hit) toggleExclUf(hit.uf); },
        { onLeave: () => { if (hoverReqUf) { hoverReqUf = ""; mapReqUf?.queueDraw(); } } }
      );
    }

    if (!mapLoc && $("dom-loc-map")) {
      mapLoc = createSimpleMap(
        $("dom-loc-map"),
        (ctx, h) => {
          const dpr = h.canvas.width / Math.max(1, h.canvas.clientWidth);
          const z = h.zoom || 3.5;

          if (viewState.locShowUf) {
            for (const item of ufGeoList) {
              const path = h.geomToPath(item.geometry);
              ctx.fillStyle = h.dark ? "rgba(15,23,42,0.14)" : "rgba(255,255,255,0.10)";
              ctx.fill(path, "evenodd");
              ctx.strokeStyle = h.dark ? "rgba(226,232,240,0.45)" : "rgba(15,23,42,0.38)";
              ctx.lineWidth = 1.0 * dpr;
              ctx.stroke(path);
            }
          }

          const muns = locMapData?.municipios || [];
          const bounds = mapLoc ? mapLoc.getBounds() : BRASIL_BOX;
          const polyHits = [];
          const scrPts = [];
          let cntSem = 0, cntOutros = 0, cntSpu = 0, visCount = 0;

          const munColor = m => m.sem_sobreposicao
            ? { fill: "rgba(33,164,84,0.36)", stroke: "#21a454" }
            : (!m.tem_spu ? { fill: "rgba(19,87,190,0.32)", stroke: "#1357be" } : { fill: "rgba(245,172,43,0.36)", stroke: "#d97706" });

          for (const m of muns) {
            if (!locCategoryVisible(m)) continue;
            visCount++;
            if (m.sem_sobreposicao) cntSem++;
            else if (!m.tem_spu) cntOutros++;
            else cntSpu++;

            if (viewState.locShowPolys && m.geom) {
              const bx = m.box;
              if (!bx || !(bx[2] < bounds[0] || bx[0] > bounds[2] || bx[3] < bounds[1] || bx[1] > bounds[3])) {
                const c = munColor(m);
                const isSel = viewState.selectedLocMun?.geocodigo === m.geocodigo;
                const path = h.geomToPath(m.geom);
                ctx.fillStyle = isSel ? "rgba(7, 51, 110, 0.50)" : c.fill;
                ctx.fill(path, "evenodd");
                ctx.strokeStyle = isSel ? "#ffffff" : c.stroke;
                ctx.lineWidth = (isSel ? 2.4 : (z >= 7 ? 1.35 : 0.8)) * dpr;
                ctx.stroke(path);
                polyHits.push({ path, mun: m });
              }
            }
          }
          viewState.locPolyHits = polyHits;

          if (viewState.locShowPts) {
            const rad = (z < 6 ? 2.2 : (z < 9 ? 3.1 : 4.2)) * dpr;
            for (const m of muns) {
              if (!locCategoryVisible(m)) continue;
              if (m.lon == null || m.lat == null) continue;
              const [px, py] = h.project(m.lon, m.lat);
              if (px < -10 || py < -10 || px > h.canvas.width + 10 || py > h.canvas.height + 10) continue;
              const c = munColor(m);
              ctx.beginPath();
              ctx.arc(px, py, rad, 0, Math.PI * 2);
              ctx.fillStyle = c.stroke;
              ctx.fill();
              ctx.lineWidth = 0.8 * dpr;
              ctx.strokeStyle = h.dark ? "rgba(15,23,42,0.85)" : "rgba(255,255,255,0.92)";
              ctx.stroke();
              scrPts.push([px, py, m]);
            }
          }
          viewState.locScreenPts = scrPts;

          if ($("dom-loc-status")) {
            const det = locMapData?.clipped ? " · detalhe local" : "";
            $("dom-loc-status").textContent = `${fmtInt(visCount)} municípios exibidos${det}`;
          }
          if ($("dom-loc-legend")) {
            $("dom-loc-legend").innerHTML = `<strong>Exclusividade municipal</strong>
              <div class="dom-loc-legend-item"><span class="swatch" style="--color:#21a454"></span><span>Sem Sobreposição (${esc(fmtInt(cntSem))})</span></div>
              <div class="dom-loc-legend-item"><span class="swatch" style="--color:#1357be"></span><span>Outros órgãos s/ SPU (${esc(fmtInt(cntOutros))})</span></div>
              <div class="dom-loc-legend-item"><span class="swatch" style="--color:#f5ac2b"></span><span>Com SPU (${esc(fmtInt(cntSpu))})</span></div>`;
          }
        },
        (hit, ev) => {
          if (!hit) { hideTip(); return; }
          showTip(ev, `<strong>${esc(hit.municipio)} (${esc(hit.uf)})</strong><br>Categorias: ${esc(hit.categorias || "Sem Sobreposição")}<br>Requerimentos: <strong>${esc(fmtInt(hit.requerimentos))}</strong>`);
        },
        hit => {
          viewState.selectedLocMun = hit || null;
          renderLocDetailCard(hit);
          mapLoc?.queueDraw();
        },
        {
          pickExtra: (x, y, canvas) => {
            const ctx2 = canvas.getContext("2d");
            if (viewState.locShowPts && viewState.locScreenPts.length) {
              const dpr = canvas.width / Math.max(1, canvas.clientWidth);
              const maxD2 = (8 * dpr) * (8 * dpr);
              let best = null, bestD2 = maxD2;
              for (let i = viewState.locScreenPts.length - 1; i >= 0; i--) {
                const sp = viewState.locScreenPts[i];
                const d2 = (x - sp[0]) ** 2 + (y - sp[1]) ** 2;
                if (d2 <= bestD2) { bestD2 = d2; best = sp[2]; }
              }
              if (best) return best;
            }
            if (viewState.locShowPolys && viewState.locPolyHits.length) {
              for (let i = viewState.locPolyHits.length - 1; i >= 0; i--) {
                if (ctx2.isPointInPath(viewState.locPolyHits[i].path, x, y, "evenodd")) {
                  return viewState.locPolyHits[i].mun;
                }
              }
            }
            return null;
          },
          onViewChange: () => {
            if (isDemo || !mapLoc) return;
            const z = mapLoc.getZoom();
            clearTimeout(locFetchTimer);
            locFetchTimer = setTimeout(() => {
              if (z >= 4.8) {
                loadExclusividadeMapa(isDemo, false, mapLoc.getBounds());
              } else if (locMapData?.clipped) {
                loadExclusividadeMapa(isDemo, false, null);
              }
            }, 260);
          },
        }
      );
    }

    if (!mapCity && $("dom-cm-map")) {
      mapCity = createSimpleMap(
        $("dom-cm-map"),
        (ctx, h) => {
          const dpr = h.canvas.width / Math.max(1, h.canvas.clientWidth);
          const z = h.zoom || 8;

          for (const item of ufGeoList) {
            const path = h.geomToPath(item.geometry);
            ctx.strokeStyle = h.dark ? "rgba(226,232,240,0.22)" : "rgba(15,23,42,0.18)";
            ctx.lineWidth = 0.8 * dpr;
            ctx.stroke(path);
          }

          if (!cityMapData || !cityMapData.cidade) {
            viewState.cmPolyHits = [];
            viewState.cmScreenPts = [];
            if ($("dom-cm-status")) $("dom-cm-status").textContent = "Aguardando município…";
            if ($("dom-cm-legend")) $("dom-cm-legend").innerHTML = "<strong>Camadas do município</strong><span>Selecione uma cidade no filtro ao lado.</span>";
            return;
          }

          const city = cityMapData.cidade;
          const cPath = city.geom ? h.geomToPath(city.geom) : null;
          if (viewState.cmShowLimite && cPath) {
            ctx.fillStyle = h.dark ? "rgba(96, 165, 250, 0.08)" : "rgba(19, 87, 190, 0.06)";
            ctx.fill(cPath, "evenodd");
            ctx.strokeStyle = h.dark ? "#93c5fd" : "#0f172a";
            ctx.lineWidth = 2.0 * dpr;
            ctx.stroke(cPath);
          }

          // ImóvelGEO Polygons
          const polyHits = [];
          const igList = cityMapData.imovelgeo?.poligonos || [];
          let visIgOk = 0, visIgExec = 0;
          for (const pol of igList) {
            if (pol.concluido && !viewState.cmShowIgOk) continue;
            if (!pol.concluido && !viewState.cmShowIgExec) continue;
            if (!pol.geom) continue;
            const path = h.geomToPath(pol.geom);
            const isSel = viewState.selectedCmItem?.kind === "ig" && viewState.selectedCmItem.item.rip === pol.rip;
            ctx.fillStyle = isSel
              ? "rgba(236, 72, 153, 0.45)"
              : (pol.concluido ? "rgba(124, 58, 237, 0.34)" : "rgba(217, 119, 6, 0.34)");
            ctx.fill(path, "evenodd");
            ctx.strokeStyle = isSel ? "#ffffff" : (pol.concluido ? "#7c3aed" : "#d97706");
            ctx.lineWidth = (isSel ? 2.4 : 1.5) * dpr;
            ctx.stroke(path);
            polyHits.push({ path, item: { kind: "ig", item: pol } });
            if (pol.concluido) visIgOk++;
            else visIgExec++;
          }
          viewState.cmPolyHits = polyHits;

          // GeoPNC Lines (clipped visually to city boundary): estimado first, then producao, then publicado
          const pncLines = cityMapData.geopnc_linhas || [];
          const stageOrder = [
            { etapa: "estimado", show: viewState.cmShowPncEst, color: "#ea580c", dash: [6 * dpr, 4 * dpr], width: 2.3 * dpr },
            { etapa: "producao", show: viewState.cmShowPncProd, color: "#1357be", dash: [], width: 2.6 * dpr },
            { etapa: "publicado", show: viewState.cmShowPncPub, color: "#21a454", dash: [], width: 2.8 * dpr },
          ];
          const pncCounts = { publicado: 0, producao: 0, estimado: 0 };
          ctx.save();
          if (cPath) ctx.clip(cPath, "evenodd");
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (const stg of stageOrder) {
            if (!stg.show) continue;
            ctx.save();
            ctx.strokeStyle = stg.color;
            ctx.lineWidth = stg.width;
            ctx.setLineDash(stg.dash);
            for (const ln of pncLines) {
              if (ln.etapa !== stg.etapa || !ln.geom) continue;
              const lp = h.lineGeomToPath(ln.geom);
              ctx.stroke(lp);
              pncCounts[stg.etapa]++;
            }
            ctx.restore();
          }
          ctx.restore();

          // QualificaGEO Points
          const pts = cityMapData.qualifica?.pontos || [];
          const scrPts = [];
          const r = (z < 9 ? 2.8 : (z < 12 ? 3.7 : 4.6)) * dpr;
          let visQgOk = 0, visQgPend = 0;
          ctx.lineWidth = 1.0 * dpr;
          ctx.strokeStyle = h.dark ? "rgba(15,23,42,0.85)" : "rgba(255,255,255,0.92)";
          for (const pt of pts) {
            if (pt.qualificado && !viewState.cmShowQgOk) continue;
            if (!pt.qualificado && !viewState.cmShowQgPend) continue;
            const [px, py] = h.project(pt.lon, pt.lat);
            if (px < -10 || py < -10 || px > h.canvas.width + 10 || py > h.canvas.height + 10) continue;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fillStyle = pt.qualificado ? "#16a34a" : "#dc2626";
            ctx.fill();
            ctx.stroke();
            scrPts.push([px, py, { kind: "qg", item: pt }]);
            if (pt.qualificado) visQgOk++;
            else visQgPend++;
          }
          viewState.cmScreenPts = scrPts;

          if (viewState.selectedCmItem?.kind === "qg") {
            const sp = viewState.selectedCmItem.item;
            const [sx, sy] = h.project(sp.lon, sp.lat);
            ctx.beginPath();
            ctx.arc(sx, sy, r * 2.1, 0, Math.PI * 2);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2.6 * dpr;
            ctx.stroke();
            ctx.strokeStyle = "#0f172a";
            ctx.lineWidth = 1.4 * dpr;
            ctx.stroke();
          }

          const pncTot = pncCounts.publicado + pncCounts.producao + pncCounts.estimado;
          if ($("dom-cm-status")) {
            const qTot = cityMapData.qualifica?.total || 0;
            const qAm = cityMapData.qualifica?.amostrado ? ` (amostra de ${fmtInt(qTot)})` : "";
            $("dom-cm-status").textContent = `${city.municipio} (${city.uf}) · ${fmtInt(pncTot)} trechos · ${fmtInt(visQgOk + visQgPend)} pts${qAm} · ${fmtInt(visIgOk + visIgExec)} terrenos`;
          }
          if ($("dom-cm-legend")) {
            $("dom-cm-legend").innerHTML = `<strong>${esc(city.municipio)} (${esc(city.uf)})</strong>
              <span>GeoPNC: <b>${fmtInt(pncCounts.publicado)}</b> pub · <b>${fmtInt(pncCounts.producao)}</b> prod · <b>${fmtInt(pncCounts.estimado)}</b> est</span>
              <span>Qualifica: <b>${fmtInt(visQgOk)}</b> qualif · <b>${fmtInt(visQgPend)}</b> n/ qualif</span>
              <span>ImóvelGEO: <b>${fmtInt(visIgOk)}</b> concl · <b>${fmtInt(visIgExec)}</b> exec</span>`;
          }
        },
        (hit, ev) => {
          if (!hit) { hideTip(); return; }
          if (hit.kind === "qg") {
            const p = hit.item;
            showTip(ev, `<strong>QualificaGEO · RIP ${esc(p.rip)}</strong><br>Status: <strong>${p.qualificado ? "Qualificado" : "Não Qualificado"}</strong> (st=${esc(p.st_status ?? "—")})<br>Precisão: ${esc(p.precisao ?? "—")} · ${esc(p.fonte || "—")}`);
          } else if (hit.kind === "ig") {
            const pol = hit.item;
            showTip(ev, `<strong>ImóvelGEO · RIP ${esc(pol.rip)}</strong><br>Situação: <strong>${pol.concluido ? "Concluído" : "Em Execução / Análise"}</strong><br>Área: ${esc(fmtArea(pol.area_m2))}`);
          }
        },
        hit => {
          viewState.selectedCmItem = hit || null;
          renderCityDetailCard(hit);
          mapCity?.queueDraw();
        },
        {
          pickExtra: (x, y, canvas) => {
            const ctx2 = canvas.getContext("2d");
            if (viewState.cmScreenPts.length) {
              const dpr = canvas.width / Math.max(1, canvas.clientWidth);
              const maxD2 = (8 * dpr) * (8 * dpr);
              let best = null, bestD2 = maxD2;
              for (let i = viewState.cmScreenPts.length - 1; i >= 0; i--) {
                const sp = viewState.cmScreenPts[i];
                const d2 = (x - sp[0]) ** 2 + (y - sp[1]) ** 2;
                if (d2 <= bestD2) { bestD2 = d2; best = sp[2]; }
              }
              if (best) return best;
            }
            if (viewState.cmPolyHits.length) {
              for (let i = viewState.cmPolyHits.length - 1; i >= 0; i--) {
                if (ctx2.isPointInPath(viewState.cmPolyHits[i].path, x, y, "evenodd")) {
                  return viewState.cmPolyHits[i].item;
                }
              }
            }
            return null;
          },
        }
      );
    }
  }

  function renderLocDetailCard(m) {
    const card = $("dom-loc-detail");
    if (!card) return;
    if (!m) { card.hidden = true; card.innerHTML = ""; return; }
    card.hidden = false;
    card.innerHTML = `
      <button type="button" class="ideia-popup-close" id="dom-loc-close" aria-label="Fechar">×</button>
      <h3>${esc(m.municipio)} (${esc(m.uf)})</h3>
      <div class="qualifica-gmap-point-meta">
        <div><strong>Geocódigo:</strong> ${esc(m.geocodigo || "—")}</div>
        <div><strong>Categorias:</strong> ${esc(m.categorias || "Sem Sobreposição")}</div>
        <div><strong>Fontes:</strong> ${esc(m.fontes || "Nenhuma")}</div>
        <div><strong>Requerimentos:</strong> ${esc(fmtInt(m.requerimentos))} · <strong>SPU:</strong> ${m.tem_spu ? "Sim" : "Não"}</div>
      </div>
      <div class="qualifica-gmap-point-actions">
        <button type="button" class="button secondary" id="dom-loc-zoom">Aproximar</button>
        <button type="button" class="button primary" id="dom-loc-reg">Análise Regional</button>
      </div>`;
    $("dom-loc-close")?.addEventListener("click", () => {
      viewState.selectedLocMun = null;
      renderLocDetailCard(null);
      mapLoc?.queueDraw();
    });
    $("dom-loc-zoom")?.addEventListener("click", () => {
      if (m.box && mapLoc) mapLoc.fitBox(m.box, 0.72);
      else if (m.lon != null && m.lat != null && mapLoc) mapLoc.fitBox([m.lon - 0.18, m.lat - 0.14, m.lon + 0.18, m.lat + 0.14], 0.85);
    });
    $("dom-loc-reg")?.addEventListener("click", () => jumpToRegional(m.uf, m.municipio));
  }

  function renderCityDetailCard(sel) {
    const card = $("dom-cm-detail");
    if (!card) return;
    if (!sel) { card.hidden = true; card.innerHTML = ""; return; }
    card.hidden = false;
    if (sel.kind === "qg") {
      const p = sel.item;
      card.innerHTML = `
        <button type="button" class="ideia-popup-close" id="dom-cm-close" aria-label="Fechar">×</button>
        <h3>QualificaGEO · RIP ${esc(p.rip || "—")}</h3>
        <div><span style="color:${p.qualificado ? "#16a34a" : "#dc2626"};font-weight:700">● ${p.qualificado ? "Qualificado (st=5)" : "Não Qualificado"}</span></div>
        <div class="qualifica-gmap-point-meta">
          <div><strong>Precisão:</strong> ${esc(p.precisao ?? "—")} · <strong>Fonte:</strong> ${esc(p.fonte || "—")}</div>
          <div><strong>Geoqualificador:</strong> ${esc(p.geoq || "Não informado")}</div>
          <div><strong>Coords:</strong> ${esc(p.lat)}, ${esc(p.lon)}</div>
        </div>
        <div class="qualifica-gmap-point-actions">
          <button type="button" class="button secondary" id="dom-cm-zoom">Aproximar</button>
        </div>`;
    } else {
      const pol = sel.item;
      card.innerHTML = `
        <button type="button" class="ideia-popup-close" id="dom-cm-close" aria-label="Fechar">×</button>
        <h3>ImóvelGEO · RIP ${esc(pol.rip || "—")}</h3>
        <div><span style="color:${pol.concluido ? "#7c3aed" : "#d97706"};font-weight:700">■ ${pol.concluido ? "Concluído" : "Em Execução / Análise"}</span></div>
        <div class="qualifica-gmap-point-meta">
          <div><strong>Origem:</strong> ${esc(pol.origem || "—")} · <strong>Área:</strong> ${esc(fmtArea(pol.area_m2))}</div>
          <div><strong>Geoqualificador:</strong> ${esc(pol.geoq || "Não informado")}</div>
        </div>
        <div class="qualifica-gmap-point-actions">
          <button type="button" class="button secondary" id="dom-cm-zoom">Aproximar</button>
        </div>`;
    }
    $("dom-cm-close")?.addEventListener("click", () => {
      viewState.selectedCmItem = null;
      renderCityDetailCard(null);
      mapCity?.queueDraw();
    });
    $("dom-cm-zoom")?.addEventListener("click", () => {
      if (!mapCity) return;
      if (sel.kind === "ig" && sel.item.box) {
        mapCity.fitBox(sel.item.box, 0.72);
      } else if (sel.kind === "qg" && sel.item.lon != null && sel.item.lat != null) {
        mapCity.fitBox([sel.item.lon - 0.015, sel.item.lat - 0.012, sel.item.lon + 0.015, sel.item.lat + 0.012], 0.85);
      }
    });
  }

  // ---------- TAB 3 RENDERING ----------
  function renderFontesMini() {
    const box = $("dom-excl-fontes-mini");
    if (!box || !exclData) return;
    const rows = exclData.lista || [];
    const total = Math.max(1, rows.length);
    const counts = FONTES_ORDER.map(src => {
      let n = 0;
      for (const r of rows) {
        if (src === "Sem Sobreposição") {
          if (r.sem_sobreposicao) n++;
        } else if ((r.categorias || "").split("|").some(part => part.trim() === src)) {
          n++;
        }
      }
      return { src, count: n };
    });

    box.innerHTML = counts.map(({ src, count }) => {
      const active = exclFilters.fontes.includes(src);
      const pct = Math.min(100, (count / total) * 100);
      return `<button type="button" class="dom-fontes-mini-btn${active ? " active" : ""}" data-mini-fonte="${esc(src)}" title="Filtrar por ${esc(src)}">
        <div class="dom-fontes-mini-top"><span>${esc(src)}</span><strong>${esc(fmtInt(count))}</strong></div>
        <div class="dom-fontes-mini-track"><span style="width:${pct.toFixed(1)}%"></span></div>
      </button>`;
    }).join("");

    box.querySelectorAll("[data-mini-fonte]").forEach(btn => {
      btn.addEventListener("click", () => {
        const f = btn.dataset.miniFonte;
        if (exclFilters.fontes.includes(f)) exclFilters.fontes = exclFilters.fontes.filter(x => x !== f);
        else exclFilters.fontes = [...exclFilters.fontes, f];
        syncExclControls();
        viewState.munPageLimit = 120;
        loadExclusividade(isDemo, false);
        loadExclusividadeMapa(isDemo, false, null);
      });
    });
  }

  function renderExclusividadeBlock() {
    if (!exclData) return;
    const sem = exclData.sem_interf_spu_outros || {};
    const out = exclData.outros_sem_spu || {};
    const mun = exclData.municipios_contab || {};
    const req = exclData.requerimentos_contab || {};

    if ($("dom-kpi-sem-interf")) $("dom-kpi-sem-interf").textContent = `${fmtInt(sem.qtd)} (${fmtPct(sem.pct)})`;
    if ($("dom-kpi-outros-sem-spu")) $("dom-kpi-outros-sem-spu").textContent = `${fmtInt(out.qtd)} (${fmtPct(out.pct)})`;
    if ($("dom-kpi-mun-contab")) $("dom-kpi-mun-contab").textContent = `${fmtInt(mun.qtd)} (${fmtPct(mun.pct)})`;
    if ($("dom-kpi-mun-contab-sub")) $("dom-kpi-mun-contab-sub").textContent = `De ${fmtInt(mun.total_brasil)} municípios cadastrados`;
    if ($("dom-kpi-req-contab")) $("dom-kpi-req-contab").textContent = `${fmtInt(req.qtd)} (${fmtPct(req.pct)})`;
    if ($("dom-kpi-req-contab-sub")) $("dom-kpi-req-contab-sub").textContent = `De ${fmtInt(req.total_brasil)} requerimentos identificados`;

    renderFontesMini();
    renderMunTable();
    mapMunUf?.queueDraw();
    mapReqUf?.queueDraw();
  }

  function renderMunTable() {
    const box = $("dom-mun-table");
    const moreBtn = $("dom-mun-more");
    if (!box || !exclData) return;
    const term = viewState.munSearch.trim().toLowerCase();
    const allRows = (exclData.lista || []).filter(r =>
      !term ||
      r.municipio.toLowerCase().includes(term) ||
      r.geocodigo.toLowerCase().includes(term) ||
      r.uf.toLowerCase().includes(term) ||
      r.categorias.toLowerCase().includes(term)
    );
    const shown = allRows.slice(0, viewState.munPageLimit);
    if (moreBtn) {
      const rem = allRows.length - shown.length;
      moreBtn.hidden = rem <= 0;
      if (rem > 0) moreBtn.textContent = `Mostrar mais (${fmtInt(rem)} restantes)`;
    }
    if (!shown.length) {
      box.innerHTML = '<p class="empty">Nenhum município encontrado no filtro atual.</p>';
      return;
    }
    const fmtCats = r => {
      if (r.sem_sobreposicao || !r.categorias) {
        return '<span class="dom-cat-badge dom-cat-badge--none">Sem Sobreposição</span>';
      }
      return r.categorias.split("|").map(s => s.trim()).filter(Boolean)
        .map(s => `<span class="dom-cat-badge">${esc(s)}</span>`).join("");
    };

    box.innerHTML = `
      <table class="dom-table dom-mun-table">
        <thead><tr><th>Geocódigo</th><th>Município</th><th>UF</th><th>Categorias</th><th class="num">Req.</th><th>SPU</th></tr></thead>
        <tbody>${shown.map((r, i) => `
          <tr class="dom-mun-row" data-dom-mun-idx="${i}" title="${esc((r.fontes ? r.fontes + " · " : "") + "Clique para abrir Ficha Situacional de " + r.municipio + " (" + r.uf + ")")}">
            <td><code>${esc(r.geocodigo)}</code></td>
            <td><strong>${esc(r.municipio)}</strong></td>
            <td>${esc(r.uf)}</td>
            <td class="dom-cat-cell">${fmtCats(r)}</td>
            <td class="num">${esc(fmtInt(r.requerimentos))}</td>
            <td>${r.tem_spu ? "Sim" : "Não"}</td>
          </tr>`).join("")}
        </tbody>
      </table>`;

    box.querySelectorAll("[data-dom-mun-idx]").forEach(tr => {
      tr.addEventListener("click", () => {
        const r = shown[Number(tr.dataset.domMunIdx)];
        if (r) jumpToRegional(r.uf, r.municipio);
      });
    });
  }

  function renderRegionalBlock() {
    if (!regData) return;
    const ig = regData.imovelgeo || {};
    const qg = regData.qualificageo || {};
    const pnc = regData.geopnc || {};

    if ($("dom-ficha-title")) {
      if (regFilters.municipio) {
        $("dom-ficha-title").textContent = `${regFilters.municipio} · ${regFilters.uf || "—"}`;
      } else if (regFilters.uf) {
        $("dom-ficha-title").textContent = `UF ${regFilters.uf} · Consolidado`;
      } else {
        $("dom-ficha-title").textContent = "Brasil · Visão Consolidada";
      }
    }
    if ($("dom-ficha-meta")) {
      if (regFilters.municipio) {
        const found = allMunicipios.find(m =>
          (!regFilters.uf || m.uf === regFilters.uf) && m.municipio.toLowerCase() === regFilters.municipio.toLowerCase()
        );
        $("dom-ficha-meta").textContent = found?.geocodigo ? `Geocódigo ${found.geocodigo}` : "Município selecionado";
      } else if (regFilters.uf) {
        $("dom-ficha-meta").textContent = `Todos os municípios de ${regFilters.uf}`;
      } else {
        $("dom-ficha-meta").textContent = "Todos os municípios";
      }
    }

    if ($("dom-reg-ig-hom")) $("dom-reg-ig-hom").textContent = `${fmtInt(ig.homologados)} RIPs`;
    if ($("dom-reg-ig-afazer")) $("dom-reg-ig-afazer").textContent = `${fmtInt(ig.a_fazer)} RIPs`;
    if ($("dom-reg-ig-bar")) $("dom-reg-ig-bar").style.width = `${Math.min(100, Number(ig.pct || 0)).toFixed(2)}%`;
    if ($("dom-reg-ig-pct")) $("dom-reg-ig-pct").textContent = fmtPct(ig.pct);

    if ($("dom-reg-qg-hom")) $("dom-reg-qg-hom").textContent = `${fmtInt(qg.homologados)} RIPs`;
    if ($("dom-reg-qg-afazer")) $("dom-reg-qg-afazer").textContent = `${fmtInt(qg.a_fazer)} RIPs`;
    if ($("dom-reg-qg-bar")) $("dom-reg-qg-bar").style.width = `${Math.min(100, Number(qg.pct || 0)).toFixed(2)}%`;
    if ($("dom-reg-qg-pct")) $("dom-reg-qg-pct").textContent = fmtPct(qg.pct);

    if ($("dom-reg-pnc-pub")) $("dom-reg-pnc-pub").textContent = `${fmtDec(pnc.publicado_km)} km`;
    if ($("dom-reg-pnc-prod")) $("dom-reg-pnc-prod").textContent = `${fmtDec(pnc.produzido_km)} km`;
    if ($("dom-reg-pnc-est")) $("dom-reg-pnc-est").textContent = `${fmtDec(pnc.estimado_km)} km`;
    if ($("dom-reg-pnc-bar")) $("dom-reg-pnc-bar").style.width = `${Math.min(100, Number(pnc.pct || 0)).toFixed(2)}%`;
    if ($("dom-reg-pnc-pct")) $("dom-reg-pnc-pct").textContent = fmtPct(pnc.pct);
    if ($("dom-reg-pnc-sub")) {
      $("dom-reg-pnc-sub").textContent = `LPM: ${fmtDec(pnc.lpm_publicado_km)} pub · ${fmtDec(pnc.lpm_produzido_km)} prod · ${fmtDec(pnc.lpm_estimado_km)} est | LMEO: ${fmtDec(pnc.lmeo_publicado_km)} pub · ${fmtDec(pnc.lmeo_produzido_km)} prod · ${fmtDec(pnc.lmeo_estimado_km)} est`;
    }

    if ($("dom-reg-req")) $("dom-reg-req").textContent = fmtInt(regData.requerimentos);
    if ($("dom-reg-req-sub")) {
      $("dom-reg-req-sub").textContent = regFilters.municipio
        ? `${regFilters.municipio} (${regFilters.uf || "—"})`
        : (regFilters.uf ? `UF: ${regFilters.uf}` : "Todo o Brasil");
    }

    if ($("dom-reg-sobr-list")) {
      $("dom-reg-sobr-list").innerHTML = (regData.sobreposicoes || []).map(s =>
        `<li class="dom-sobr-item ${s.presente ? "present" : "absent"}" title="${esc(s.categoria)}"><span>${s.presente ? "✅" : "❌"}</span><span>${esc(s.categoria)}</span></li>`
      ).join("");
    }
  }

  function populateUfSelects() {
    if ($("dom-f-uf")) {
      $("dom-f-uf").innerHTML = '<option value="">Adicionar UF…</option>' + UFS_ALL.map(u => `<option value="${u}">${u}</option>`).join("");
    }
    if ($("dom-reg-uf")) {
      $("dom-reg-uf").innerHTML = '<option value="">Todas as UFs</option>' + UFS_ALL.map(u => `<option value="${u}">${u}</option>`).join("");
      $("dom-reg-uf").value = regFilters.uf;
    }
    populateRegMunicipios();
  }

  function populateRegMunicipios() {
    const sel = $("dom-reg-mun");
    if (!sel) return;
    const filtered = allMunicipios.filter(m => !regFilters.uf || m.uf === regFilters.uf);
    sel.innerHTML = '<option value="">Todos os municípios</option>' + filtered.map(m => {
      const lbl = regFilters.uf ? m.municipio : `${m.municipio} (${m.uf})`;
      return `<option value="${esc(m.municipio)}" data-uf="${esc(m.uf)}">${esc(lbl)}</option>`;
    }).join("");
    if (regFilters.municipio) {
      const found = filtered.find(m => m.municipio.toLowerCase() === regFilters.municipio.toLowerCase());
      if (found) sel.value = found.municipio;
      else regFilters.municipio = "";
    }
  }

  function syncExclControls() {
    document.querySelectorAll("#dom-f-fontes .dom-fonte-chip").forEach(btn => {
      const act = exclFilters.fontes.includes(btn.dataset.fonte);
      btn.classList.toggle("active", act);
      btn.setAttribute("aria-pressed", String(act));
    });
    if ($("dom-f-spu-nao") && $("dom-f-spu-sim")) {
      $("dom-f-spu-nao").classList.toggle("active", !exclFilters.incluir_spu);
      $("dom-f-spu-nao").setAttribute("aria-pressed", String(!exclFilters.incluir_spu));
      $("dom-f-spu-sim").classList.toggle("active", exclFilters.incluir_spu);
      $("dom-f-spu-sim").setAttribute("aria-pressed", String(exclFilters.incluir_spu));
    }
    if ($("dom-f-uf-chips")) {
      $("dom-f-uf-chips").innerHTML = exclFilters.ufs.map(uf =>
        `<button type="button" class="ideia-chip" data-dom-rm-uf="${esc(uf)}" title="Remover ${esc(uf)}">${esc(uf)} ×</button>`
      ).join("");
    }
    const any = Boolean(exclFilters.fontes.length || exclFilters.ufs.length || exclFilters.incluir_spu);
    if ($("dom-f-clear")) $("dom-f-clear").hidden = !any;
  }

  function syncRegControls() {
    if ($("dom-reg-uf")) $("dom-reg-uf").value = regFilters.uf;
    if ($("dom-reg-mun")) $("dom-reg-mun").value = regFilters.municipio;
    if ($("dom-reg-clear")) $("dom-reg-clear").hidden = !(regFilters.uf || regFilters.municipio);
  }

  function toggleExclUf(uf) {
    if (!uf) return;
    if (exclFilters.ufs.includes(uf)) exclFilters.ufs = exclFilters.ufs.filter(x => x !== uf);
    else exclFilters.ufs = [...exclFilters.ufs, uf];
    syncExclControls();
    loadExclusividade(isDemo, false);
    loadExclusividadeMapa(isDemo, false, null);
  }

  function jumpToRegional(uf, municipio) {
    regFilters.uf = uf || "";
    regFilters.municipio = municipio || "";
    location.hash = "#dominialidade-dominial";
    setTab("dominial");
    populateRegMunicipios();
    syncRegControls();
    loadRegional(isDemo, false);
    loadCidadeMapa(isDemo, false);
    $("dom-reg-uf")?.closest("details")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------- FETCHERS ----------
  async function loadGeral(demo = false, force = false) {
    if (geralReq && !force) return geralReq;
    isDemo = Boolean(demo);
    setNotice("");
    const run = (async () => {
      if (isDemo) {
        geralData = buildDemoGeral();
      } else {
        const res = await fetch("/api/dominialidade/geral" + (force ? "?refresh=1" : ""));
        const val = await res.json();
        if (!res.ok) throw new Error(val.erro || "Não foi possível carregar Dominialidade.");
        geralData = val;
      }
      loadedGeral = true;
      if ($("home-dominialidade-meta")) {
        $("home-dominialidade-meta").textContent = `Geral: ${fmtPct(geralData.score_geral)} · QG ${fmtPct(geralData.score_qualificageo)} · IG ${fmtPct(geralData.score_imovelgeo)} · PNC ${fmtPct(geralData.score_geopnc)}`;
      }
      renderGeralTab();
      renderProjetosTab();
    })().catch(err => setNotice(err.message)).finally(() => { geralReq = null; });
    geralReq = run;
    return run;
  }

  function exclQs(extra = {}) {
    const qs = new URLSearchParams();
    if (exclFilters.ufs.length) qs.set("ufs", exclFilters.ufs.join(","));
    if (exclFilters.fontes.length) qs.set("fontes", exclFilters.fontes.join(","));
    qs.set("incluir_spu", exclFilters.incluir_spu ? "1" : "0");
    for (const [k, v] of Object.entries(extra)) {
      if (v) qs.set(k, v);
    }
    return qs.toString();
  }

  async function loadExclusividade(demo = false, force = false) {
    if (exclReq && !force) return exclReq;
    const run = (async () => {
      if (demo) {
        exclData = buildDemoExclusividade().excl;
      } else {
        const res = await fetch("/api/dominialidade/exclusividade?" + exclQs({ refresh: force ? "1" : "" }));
        const val = await res.json();
        if (!res.ok) throw new Error(val.erro || "Falha ao carregar exclusividade de fontes.");
        exclData = val;
      }
      renderExclusividadeBlock();
    })().catch(err => setNotice(err.message)).finally(() => { exclReq = null; });
    exclReq = run;
    return run;
  }

  async function loadExclusividadeMapa(demo = false, force = false, bounds = null) {
    if (locMapReq && !force && !bounds) return locMapReq;
    if ($("dom-loc-status")) $("dom-loc-status").textContent = "Carregando polígonos…";
    const run = (async () => {
      if (demo) {
        locMapData = buildDemoExclusividade().mapa;
      } else {
        const extra = { refresh: force ? "1" : "" };
        if (bounds && bounds.length === 4) {
          extra.limites = bounds.map(x => Number(x.toFixed(4))).join(",");
        }
        const res = await fetch("/api/dominialidade/exclusividade-mapa?" + exclQs(extra));
        const val = await res.json();
        if (!res.ok) throw new Error(val.erro || "Falha ao carregar localização dos municípios.");
        for (const m of (val.municipios || [])) {
          m.box = geomBbox(m.geom);
        }
        locMapData = val;
      }
      mapLoc?.queueDraw();
    })().catch(err => {
      if ($("dom-loc-status")) $("dom-loc-status").textContent = err.message;
    }).finally(() => { locMapReq = null; });
    locMapReq = run;
    return run;
  }

  async function loadRegional(demo = false, force = false) {
    if (regReq && !force) return regReq;
    const run = (async () => {
      if (demo) {
        const d = buildDemoRegional();
        regData = d;
        if (!allMunicipios.length && d.municipios_lista) {
          allMunicipios = d.municipios_lista;
          populateRegMunicipios();
        }
      } else {
        const qs = new URLSearchParams();
        if (regFilters.uf) qs.set("uf", regFilters.uf);
        if (regFilters.municipio) qs.set("municipio", regFilters.municipio);
        if (!allMunicipios.length || force) qs.set("incluir_municipios", "1");
        if (force) qs.set("refresh", "1");
        const res = await fetch("/api/dominialidade/regional?" + qs.toString());
        const val = await res.json();
        if (!res.ok) throw new Error(val.erro || "Falha ao carregar análise regional.");
        regData = val;
        if (val.municipios_lista) {
          allMunicipios = val.municipios_lista;
          populateRegMunicipios();
        }
      }
      renderRegionalBlock();
    })().catch(err => setNotice(err.message)).finally(() => { regReq = null; });
    regReq = run;
    return run;
  }

  async function loadCidadeMapa(demo = false, force = false) {
    if (!regFilters.municipio) {
      cityMapData = null;
      viewState.selectedCmItem = null;
      renderCityDetailCard(null);
      if ($("dom-cm-empty")) $("dom-cm-empty").hidden = false;
      if ($("dom-cm-title")) $("dom-cm-title").textContent = "Mapa Espacial do Município";
      if ($("dom-cm-status")) $("dom-cm-status").textContent = "Aguardando município…";
      mapCity?.queueDraw();
      return;
    }

    if (!regFilters.uf && allMunicipios.length) {
      const m = allMunicipios.find(x => x.municipio.toLowerCase() === regFilters.municipio.toLowerCase());
      if (m) regFilters.uf = m.uf;
    }
    if (!regFilters.uf) return;

    if (cityMapReq && !force) return cityMapReq;
    if ($("dom-cm-empty")) $("dom-cm-empty").hidden = true;
    if ($("dom-cm-title")) $("dom-cm-title").textContent = `Mapa Espacial · ${regFilters.municipio} (${regFilters.uf})`;
    if ($("dom-cm-status")) $("dom-cm-status").textContent = `Carregando camadas de ${regFilters.municipio}…`;
    viewState.selectedCmItem = null;
    renderCityDetailCard(null);

    const run = (async () => {
      if (demo) {
        cityMapData = buildDemoCidadeMapa(regFilters.uf, regFilters.municipio);
      } else {
        const qs = new URLSearchParams({ uf: regFilters.uf, municipio: regFilters.municipio });
        if (force) qs.set("refresh", "1");
        const res = await fetch("/api/dominialidade/cidade-mapa?" + qs.toString());
        const val = await res.json();
        if (!res.ok) throw new Error(val.erro || "Falha ao carregar mapa espacial do município.");
        cityMapData = val;
      }
      if (mapCity) {
        mapCity.resize();
        if (cityMapData?.cidade?.bbox) mapCity.fitBox(cityMapData.cidade.bbox, 0.86);
        else mapCity.queueDraw();
      }
    })().catch(err => {
      if ($("dom-cm-status")) $("dom-cm-status").textContent = err.message;
    }).finally(() => { cityMapReq = null; });
    cityMapReq = run;
    return run;
  }

  function syncToggleBlocksBtn() {
    const blocks = [...($("dom-dominial")?.querySelectorAll("details.qualifica-block") || [])];
    const anyOpen = blocks.some(d => d.open);
    const btn = $("dom-toggle-blocks");
    if (btn) {
      btn.hidden = activeTab !== "dominial";
      const lbl = btn.querySelector("span");
      const txt = anyOpen ? "Recolher blocos" : "Expandir blocos";
      if (lbl) lbl.textContent = txt;
      btn.title = txt;
    }
  }

  function setTab(tab) {
    activeTab = tab === "projetos" ? "projetos" : (tab === "dominial" ? "dominial" : "geral");
    if ($("dom-geral")) $("dom-geral").hidden = activeTab !== "geral";
    if ($("dom-projetos")) $("dom-projetos").hidden = activeTab !== "projetos";
    if ($("dom-dominial")) $("dom-dominial").hidden = activeTab !== "dominial";

    const mapTabs = {
      geral: $("dom-tab-geral"),
      projetos: $("dom-tab-projetos"),
      dominial: $("dom-tab-dominial"),
    };
    for (const [k, el] of Object.entries(mapTabs)) {
      if (!el) continue;
      if (k === activeTab) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    }
    syncToggleBlocksBtn();

    if (!loadedGeral) {
      loadGeral(isDemo, false);
    }
    if (activeTab === "dominial") {
      populateUfSelects();
      syncExclControls();
      syncRegControls();
      loadBrasilUfs().then(() => {
        ensureMaps();
        resizeAllMaps();
      });
      if (!loadedDominial) {
        loadedDominial = true;
        Promise.all([
          loadExclusividade(isDemo, false),
          loadExclusividadeMapa(isDemo, false, null),
          loadRegional(isDemo, false),
          loadCidadeMapa(isDemo, false),
        ]);
      }
    }
  }

  function resizeAllMaps() {
    mapMunUf?.resize();
    mapReqUf?.resize();
    mapLoc?.resize();
    mapCity?.resize();
  }

  // ---------- BASEMAP POPOVER ----------
  function closeAllBasemapPops(exceptPop = null) {
    document.querySelectorAll("#dominialidade-view .dom-bm-pop").forEach(pop => {
      if (pop === exceptPop) return;
      pop.hidden = true;
      pop.closest(".q-map-fab-bar")?.querySelector("[data-dom-bm-toggle]")?.setAttribute("aria-expanded", "false");
    });
  }
  function renderBasemapPops() {
    if (typeof BASEMAPS === "undefined") return;
    const html = BASEMAPS.map(b =>
      `<button type="button" class="q-map-bm-opt${b.id === viewState.basemapId ? " active" : ""}" data-dom-bm="${esc(b.id)}"><span class="q-map-bm-dot"></span><span>${esc(b.label)}</span></button>`
    ).join("");
    document.querySelectorAll("#dominialidade-view .dom-bm-pop").forEach(pop => { pop.innerHTML = html; });
  }
  function setBasemap(id) {
    viewState.basemapId = id || "esri_gray";
    renderBasemapPops();
    closeAllBasemapPops();
    mapMunUf?.queueDraw();
    mapReqUf?.queueDraw();
    mapLoc?.queueDraw();
    mapCity?.queueDraw();
  }
  renderBasemapPops();
  document.querySelectorAll("#dominialidade-view .q-map-fab-bar").forEach(bar => {
    bar.addEventListener("click", ev => {
      const bmBtn = ev.target.closest("[data-dom-bm-toggle]");
      if (bmBtn) {
        const pop = bar.querySelector(".dom-bm-pop");
        if (!pop) return;
        const willOpen = pop.hidden;
        closeAllBasemapPops(willOpen ? pop : null);
        pop.hidden = !willOpen;
        bmBtn.setAttribute("aria-expanded", String(willOpen));
        return;
      }
      const opt = ev.target.closest("[data-dom-bm]");
      if (opt) setBasemap(opt.dataset.domBm);
    });
  });

  // ---------- EVENT WIRING ----------
  $("dom-refresh")?.addEventListener("click", () => {
    const p = [loadGeral(isDemo, true)];
    if (activeTab === "dominial" || loadedDominial) {
      p.push(
        loadExclusividade(isDemo, true),
        loadExclusividadeMapa(isDemo, true, null),
        loadRegional(isDemo, true),
        loadCidadeMapa(isDemo, true)
      );
    }
    Promise.all(p);
  });

  $("dom-toggle-blocks")?.addEventListener("click", () => {
    const blocks = [...($("dom-dominial")?.querySelectorAll("details.qualifica-block") || [])];
    const anyOpen = blocks.some(d => d.open);
    blocks.forEach(d => { d.open = !anyOpen; });
    syncToggleBlocksBtn();
    if (!anyOpen) resizeAllMaps();
  });

  $("dom-dominial")?.addEventListener("toggle", ev => {
    if (ev.target?.matches?.("details.qualifica-block")) {
      syncToggleBlocksBtn();
      if (ev.target.open) requestAnimationFrame(resizeAllMaps);
    }
  }, true);

  $("dom-geral-search")?.addEventListener("input", ev => {
    viewState.geralSearch = ev.target.value || "";
    renderGeralTable();
  });

  $("dom-geral-csv")?.addEventListener("click", () => {
    if (!geralData?.situacao_geral?.length) return;
    downloadCsv(
      "dominialidade-situacao-geral.csv",
      ["UF", "QG Concluídos", "QG Total", "QualificaGEO (%)", "IG Concluídos", "IG Total", "ImóvelGEO (%)", "GeoPNC Publicado (km)", "GeoPNC Total (km)", "GeoPNC (%)", "Percentual Geral (%)"],
      geralData.situacao_geral.map(r => [
        r.uf, r.qualificageo_homologados, r.qualificageo_total, fmtDec(r.qualificageo_porcentagem),
        r.imovelgeo_homologados, r.imovelgeo_total, fmtDec(r.imovelgeo_porcentagem),
        fmtDec(r.geopnc_publicado_km), fmtDec(r.geopnc_total_km), fmtDec(r.geopnc_porcentagem),
        fmtDec(r.porcentagem_geral),
      ])
    );
  });

  $("dom-proj-mode-total")?.addEventListener("click", () => { viewState.projMode = "Total"; renderProjetosTab(); });
  $("dom-proj-mode-pct")?.addEventListener("click", () => { viewState.projMode = "Porcentagem"; renderProjetosTab(); });

  $("dom-f-fontes")?.addEventListener("click", ev => {
    const btn = ev.target.closest("[data-fonte]");
    if (!btn) return;
    const f = btn.dataset.fonte;
    if (exclFilters.fontes.includes(f)) exclFilters.fontes = exclFilters.fontes.filter(x => x !== f);
    else exclFilters.fontes = [...exclFilters.fontes, f];
    syncExclControls();
    viewState.munPageLimit = 120;
    loadExclusividade(isDemo, false);
    loadExclusividadeMapa(isDemo, false, null);
  });

  $("dom-f-spu-nao")?.addEventListener("click", () => {
    if (!exclFilters.incluir_spu) return;
    exclFilters.incluir_spu = false;
    syncExclControls();
    viewState.munPageLimit = 120;
    loadExclusividade(isDemo, false);
    loadExclusividadeMapa(isDemo, false, null);
  });

  $("dom-f-spu-sim")?.addEventListener("click", () => {
    if (exclFilters.incluir_spu) return;
    exclFilters.incluir_spu = true;
    syncExclControls();
    viewState.munPageLimit = 120;
    loadExclusividade(isDemo, false);
    loadExclusividadeMapa(isDemo, false, null);
  });

  $("dom-f-uf")?.addEventListener("change", ev => {
    const uf = ev.target.value;
    ev.target.value = "";
    if (uf) toggleExclUf(uf);
  });

  $("dom-f-uf-chips")?.addEventListener("click", ev => {
    const btn = ev.target.closest("[data-dom-rm-uf]");
    if (btn) toggleExclUf(btn.dataset.domRmUf);
  });

  $("dom-f-clear")?.addEventListener("click", () => {
    exclFilters.fontes = [];
    exclFilters.ufs = [];
    exclFilters.incluir_spu = false;
    viewState.munPageLimit = 120;
    syncExclControls();
    loadExclusividade(isDemo, false);
    loadExclusividadeMapa(isDemo, false, null);
  });

  $("dom-mun-search")?.addEventListener("input", ev => {
    viewState.munSearch = ev.target.value || "";
    viewState.munPageLimit = 120;
    renderMunTable();
  });

  $("dom-mun-more")?.addEventListener("click", () => {
    viewState.munPageLimit += 200;
    renderMunTable();
  });

  $("dom-mun-csv")?.addEventListener("click", () => {
    if (!exclData?.lista?.length) return;
    downloadCsv(
      "dominialidade-exclusividade-municipios.csv",
      ["Geocódigo", "Município", "UF", "Categorias", "Fontes", "Requerimentos", "Também possui SPU"],
      exclData.lista.map(r => [r.geocodigo, r.municipio, r.uf, r.categorias, r.fontes, r.requerimentos, r.tem_spu ? "Sim" : "Não"])
    );
  });

  $("dom-map-mun-uf-reset")?.addEventListener("click", () => mapMunUf?.fitBrasil());
  $("dom-map-req-uf-reset")?.addEventListener("click", () => mapReqUf?.fitBrasil());
  $("dom-loc-reset")?.addEventListener("click", () => {
    mapLoc?.fitBrasil();
    if (locMapData?.clipped) loadExclusividadeMapa(isDemo, false, null);
  });

  $("dom-loc-expand")?.addEventListener("click", () => {
    const card = $("dom-loc-card");
    if (!card) return;
    const exp = card.classList.toggle("imovel-pts-expanded");
    $("dom-loc-expand").classList.toggle("active", exp);
    setTimeout(() => mapLoc?.resize(), 60);
  });

  [
    ["dom-loc-chk-polys", "locShowPolys"],
    ["dom-loc-chk-pts", "locShowPts"],
    ["dom-loc-chk-uf", "locShowUf"],
    ["dom-loc-chk-sem", "locShowSem"],
    ["dom-loc-chk-outros", "locShowOutros"],
    ["dom-loc-chk-spu", "locShowSpu"],
  ].forEach(([id, prop]) => {
    $(id)?.addEventListener("change", ev => {
      viewState[prop] = ev.target.checked;
      mapLoc?.queueDraw();
    });
  });

  $("dom-cm-reset")?.addEventListener("click", () => {
    if (cityMapData?.cidade?.bbox) mapCity?.fitBox(cityMapData.cidade.bbox, 0.86);
    else mapCity?.fitBrasil();
  });

  $("dom-cm-expand")?.addEventListener("click", () => {
    const card = $("dom-citymap-card");
    if (!card) return;
    const exp = card.classList.toggle("imovel-pts-expanded");
    $("dom-cm-expand").classList.toggle("active", exp);
    setTimeout(() => mapCity?.resize(), 60);
  });

  [
    ["dom-cm-chk-limite", "cmShowLimite"],
    ["dom-cm-chk-pnc-pub", "cmShowPncPub"],
    ["dom-cm-chk-pnc-prod", "cmShowPncProd"],
    ["dom-cm-chk-pnc-est", "cmShowPncEst"],
    ["dom-cm-chk-qg-ok", "cmShowQgOk"],
    ["dom-cm-chk-qg-pend", "cmShowQgPend"],
    ["dom-cm-chk-ig-ok", "cmShowIgOk"],
    ["dom-cm-chk-ig-exec", "cmShowIgExec"],
  ].forEach(([id, prop]) => {
    $(id)?.addEventListener("change", ev => {
      viewState[prop] = ev.target.checked;
      mapCity?.queueDraw();
    });
  });

  $("dom-reg-uf")?.addEventListener("change", ev => {
    regFilters.uf = ev.target.value || "";
    regFilters.municipio = "";
    populateRegMunicipios();
    syncRegControls();
    loadRegional(isDemo, false);
    loadCidadeMapa(isDemo, false);
  });

  $("dom-reg-mun")?.addEventListener("change", ev => {
    const sel = ev.target;
    const opt = sel.selectedOptions?.[0];
    regFilters.municipio = sel.value || "";
    if (!regFilters.uf && opt?.dataset?.uf) {
      regFilters.uf = opt.dataset.uf;
      populateRegMunicipios();
    }
    syncRegControls();
    loadRegional(isDemo, false);
    loadCidadeMapa(isDemo, false);
  });

  $("dom-reg-clear")?.addEventListener("click", () => {
    regFilters.uf = "";
    regFilters.municipio = "";
    populateRegMunicipios();
    syncRegControls();
    loadRegional(isDemo, false);
    loadCidadeMapa(isDemo, false);
  });

  window.geoDominialidade = {
    ensureLoaded(demo, tab) {
      isDemo = Boolean(demo);
      setTab(tab || activeTab);
    },
    async load(demo, force = false) {
      isDemo = Boolean(demo);
      await loadGeral(isDemo, force);
      if (loadedDominial || activeTab === "dominial") {
        await Promise.all([
          loadExclusividade(isDemo, force),
          loadExclusividadeMapa(isDemo, force, null),
          loadRegional(isDemo, force),
          loadCidadeMapa(isDemo, force),
        ]);
      }
    },
    resize: resizeAllMaps,
  };
})();
