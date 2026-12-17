(() => {
  "use strict";

  const THEME_KEY = "cggeo_theme";
  const VALID_THEMES = new Set(["light", "marsala", "gis"]);
  function applyTheme(raw) {
    const theme = raw === "night" ? "marsala" : (VALID_THEMES.has(raw) ? raw : "light");
    if (theme === "light") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    const sel = document.getElementById("theme-select");
    if (sel) sel.value = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch {}
  }
  try { applyTheme(localStorage.getItem(THEME_KEY) || "light"); } catch { applyTheme("light"); }

  const origFetch = window.fetch.bind(window);
  const cache = new Map();

  async function loadJson(relPath) {
    if (!cache.has(relPath)) {
      cache.set(relPath, (async () => {
        const res = await origFetch(relPath);
        if (!res.ok) throw new Error(`Falha ao carregar ${relPath} (${res.status})`);
        return res.json();
      })());
    }
    return cache.get(relPath);
  }

  function jsonResponse(payload) {
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  function parseList(raw, upper = false) {
    if (!raw) return [];
    const seen = new Set();
    const out = [];
    for (const p of String(raw).split(",")) {
      const s = upper ? p.trim().toUpperCase() : p.trim();
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    }
    return out;
  }

  function matchesExclusividade(uf, cats, semSobrep, temSpu, ufs, fontes, incluirSpu) {
    if (ufs.length && !ufs.includes(uf)) return false;
    if (!incluirSpu && temSpu) return false;
    if (fontes.length) {
      const hasSem = fontes.includes("Sem Sobreposição");
      const allowed = fontes.filter(f => f !== "Sem Sobreposição");
      const okSem = Boolean(semSobrep && hasSem);
      const okCats = cats.length > 0 && cats.every(c => allowed.includes(c));
      if (!okSem && !okCats) return false;
    }
    return true;
  }

  function geomBbox(geom) {
    if (!geom || !geom.coordinates) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const walk = coords => {
      if (!Array.isArray(coords)) return;
      if (typeof coords[0] === "number" && typeof coords[1] === "number") {
        if (coords[0] < minX) minX = coords[0];
        if (coords[1] < minY) minY = coords[1];
        if (coords[0] > maxX) maxX = coords[0];
        if (coords[1] > maxY) maxY = coords[1];
        return;
      }
      for (const c of coords) walk(c);
    };
    walk(geom.coordinates);
    return minX <= maxX ? [minX, minY, maxX, maxY] : null;
  }

  async function handleExclusividade(qs) {
    const base = await loadJson("./data/dominialidade/exclusividade.json");
    const ufs = parseList(qs.get("ufs"), true);
    const fontes = parseList(qs.get("fontes"), false);
    const incluirSpu = ["1", "true", "sim", "yes", "s"].includes((qs.get("incluir_spu") || "").toLowerCase());

    const lista = [];
    let reqSoma = 0;
    const ufMunMap = new Map();
    const ufReqMap = new Map();
    for (const r of (base.lista || [])) {
      if (!matchesExclusividade(r.uf, r.cats || [], r.sem_sobreposicao, r.tem_spu, ufs, fontes, incluirSpu)) continue;
      const req = Number(r.requerimentos || 0);
      reqSoma += req;
      if (r.uf) {
        ufMunMap.set(r.uf, (ufMunMap.get(r.uf) || 0) + 1);
        ufReqMap.set(r.uf, (ufReqMap.get(r.uf) || 0) + req);
      }
      lista.push({
        geocodigo: r.geocodigo,
        municipio: r.municipio,
        uf: r.uf,
        categorias: r.categorias,
        fontes: r.fontes,
        requerimentos: req,
        tem_spu: r.tem_spu,
        sem_sobreposicao: r.sem_sobreposicao,
      });
    }
    const denMun = Number(base.municipios_contab?.total_brasil || 0);
    const denReq = Number(base.requerimentos_contab?.total_brasil || 0);
    const porUfMun = [...ufMunMap.entries()]
      .map(([uf, municipios]) => ({ uf, municipios }))
      .sort((a, b) => (b.municipios - a.municipios) || a.uf.localeCompare(b.uf));
    const porUfReq = [...ufReqMap.entries()]
      .map(([uf, requerimentos]) => ({ uf, requerimentos }))
      .sort((a, b) => (b.requerimentos - a.requerimentos) || a.uf.localeCompare(b.uf));

    return {
      sem_interf_spu_outros: base.sem_interf_spu_outros,
      outros_sem_spu: base.outros_sem_spu,
      municipios_contab: {
        qtd: lista.length,
        total_brasil: denMun,
        pct: denMun > 0 ? Math.round((10000 * lista.length) / denMun) / 100 : 0,
      },
      requerimentos_contab: {
        qtd: reqSoma,
        total_brasil: denReq,
        pct: denReq > 0 ? Math.round((10000 * reqSoma) / denReq) / 100 : 0,
      },
      por_uf_municipios: porUfMun,
      por_uf_requerimentos: porUfReq,
      lista,
    };
  }

  async function handleExclusividadeMapa(qs) {
    const [mapa, excl] = await Promise.all([
      loadJson("./data/dominialidade/exclusividade_mapa.json"),
      loadJson("./data/dominialidade/exclusividade.json"),
    ]);
    const catsByGeo = new Map();
    for (const r of (excl.lista || [])) catsByGeo.set(String(r.geocodigo), r.cats || []);

    const ufs = parseList(qs.get("ufs"), true);
    const fontes = parseList(qs.get("fontes"), false);
    const incluirSpu = ["1", "true", "sim", "yes", "s"].includes((qs.get("incluir_spu") || "").toLowerCase());
    let bounds = null;
    const rawLim = qs.get("limites");
    if (rawLim) {
      const pts = rawLim.split(",").map(Number);
      if (pts.length === 4 && pts.every(Number.isFinite) && pts[0] < pts[2] && pts[1] < pts[3]) bounds = pts;
    }

    const municipios = [];
    for (const m of (mapa.municipios || [])) {
      const cats = catsByGeo.get(String(m.geocodigo)) || [];
      if (!matchesExclusividade(m.uf, cats, m.sem_sobreposicao, m.tem_spu, ufs, fontes, incluirSpu)) continue;
      if (bounds) {
        if (!m._box) m._box = geomBbox(m.geom);
        const b = m._box;
        if (b && (b[2] < bounds[0] || b[0] > bounds[2] || b[3] < bounds[1] || b[1] > bounds[3])) continue;
      }
      municipios.push(m);
    }
    return {
      total: municipios.length,
      tol: mapa.tol || 0.015,
      clipped: Boolean(bounds),
      municipios,
    };
  }

  async function handleRegional(qs) {
    const reg = await loadJson("./data/dominialidade/regional.json");
    const uf = (qs.get("uf") || "").trim().toUpperCase();
    const mun = (qs.get("municipio") || "").trim();
    const incluirMuns = qs.get("incluir_municipios") === "1";

    let qgHom = 0, qgAf = 0, qgTot = 0;
    let igHom = 0, igAf = 0, igTot = 0;
    let lpmPr = 0, lmeoPr = 0, lpmPu = 0, lmeoPu = 0, lpmEs = 0, lmeoEs = 0;
    let reqs = 0;
    const catCount = (reg.sobreposicao_categorias || []).length;
    const present = new Array(catCount).fill(false);

    const munFold = mun.toLowerCase();
    for (const r of (reg.municipios || [])) {
      if (uf && r.u !== uf) continue;
      if (mun && r.m.toLowerCase() !== munFold) continue;
      qgHom += r.qh; qgAf += r.qa; qgTot += r.qt;
      igHom += r.ih; igAf += r.ia; igTot += r.it;
      lpmPr += r.lpm_pr; lmeoPr += r.lmeo_pr;
      lpmPu += r.lpm_pu; lmeoPu += r.lmeo_pu;
      lpmEs += r.lpm_es; lmeoEs += r.lmeo_es;
      reqs += r.req;
      for (const idx of (r.c || [])) present[idx] = true;
    }

    if (!mun) {
      lpmPu = 0; lmeoPu = 0; lpmPr = 0; lmeoPr = 0; lpmEs = 0; lmeoEs = 0;
      for (const [kUf, p] of Object.entries(reg.uf_pnc || {})) {
        if (uf && kUf !== uf) continue;
        lpmPu += p.lpm_pub; lmeoPu += p.lmeo_pub;
        lpmPr += p.lpm_prod; lmeoPr += p.lmeo_prod;
        lpmEs += p.lpm_est; lmeoEs += p.lmeo_est;
      }
    }

    const r2 = n => Math.round(n * 100) / 100;
    const pncPub = r2(lpmPu + lmeoPu);
    const pncProd = r2(lpmPr + lmeoPr);
    const pncEst = r2(lpmEs + lmeoEs);
    const pncTot = r2(pncPub + pncProd + pncEst);

    const res = {
      imovelgeo: {
        homologados: igHom,
        a_fazer: igAf,
        total: igTot,
        pct: igTot > 0 ? r2((100 * igHom) / igTot) : 0,
      },
      qualificageo: {
        homologados: qgHom,
        a_fazer: qgAf,
        total: qgTot,
        pct: qgTot > 0 ? r2((100 * qgHom) / qgTot) : 0,
      },
      geopnc: {
        produzido_km: pncProd,
        publicado_km: pncPub,
        estimado_km: pncEst,
        total_km: pncTot,
        pct: pncTot > 0 ? r2((100 * pncPub) / pncTot) : 0,
        lpm_produzido_km: r2(lpmPr),
        lmeo_produzido_km: r2(lmeoPr),
        lpm_publicado_km: r2(lpmPu),
        lmeo_publicado_km: r2(lmeoPu),
        lpm_estimado_km: r2(lpmEs),
        lmeo_estimado_km: r2(lmeoEs),
      },
      requerimentos: reqs,
      sobreposicoes: (reg.sobreposicao_categorias || []).map((categoria, i) => ({
        categoria,
        presente: Boolean(present[i]),
      })),
    };
    if (incluirMuns) {
      res.municipios_lista = (reg.municipios || []).map(r => ({
        uf: r.u,
        municipio: r.m,
        geocodigo: r.g,
      }));
    }
    return res;
  }

  async function handleCidadeMapa(qs) {
    const mapa = await loadJson("./data/dominialidade/exclusividade_mapa.json");
    const uf = (qs.get("uf") || "").trim().toUpperCase();
    const mun = (qs.get("municipio") || "").trim().toLowerCase();
    const found = (mapa.municipios || []).find(
      m => (!uf || m.uf === uf) && m.municipio.toLowerCase() === mun
    );
    if (!found) {
      return new Response(JSON.stringify({ erro: "Município não encontrado na base pública." }), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }
    const bbox = geomBbox(found.geom) || [found.lon - 0.1, found.lat - 0.1, found.lon + 0.1, found.lat + 0.1];
    return {
      cidade: {
        geocodigo: found.geocodigo,
        municipio: found.municipio,
        uf: found.uf,
        bbox,
        geom: found.geom,
      },
      geopnc_linhas: [],
      qualifica: { total: 0, qualificados: 0, nao_qualificados: 0, exibidos: 0, amostrado: false, pontos: [] },
      imovelgeo: { total: 0, concluidos: 0, em_execucao: 0, poligonos: [] },
    };
  }

  window.fetch = async (input, init) => {
    const urlStr = typeof input === "string" ? input : (input?.url || "");
    const u = new URL(urlStr, window.location.href);
    const path = u.pathname;
    if (path.endsWith("/brasil-ufs.geojson")) {
      return origFetch("./brasil-ufs.geojson", init);
    }
    if (path.endsWith("/api/dominialidade/geral")) {
      return jsonResponse(await loadJson("./data/dominialidade/geral.json"));
    }
    if (path.endsWith("/api/dominialidade/exclusividade")) {
      return jsonResponse(await handleExclusividade(u.searchParams));
    }
    if (path.endsWith("/api/dominialidade/exclusividade-mapa")) {
      return jsonResponse(await handleExclusividadeMapa(u.searchParams));
    }
    if (path.endsWith("/api/dominialidade/regional")) {
      return jsonResponse(await handleRegional(u.searchParams));
    }
    if (path.endsWith("/api/dominialidade/cidade-mapa")) {
      const out = await handleCidadeMapa(u.searchParams);
      return out instanceof Response ? out : jsonResponse(out);
    }
    return origFetch(input, init);
  };

  function resolveTab() {
    const h = (location.hash || "#dominialidade-geral").toLowerCase();
    if (h === "#dominialidade-projetos") return "projetos";
    if (h === "#dominialidade-dominial") return "dominial";
    return "geral";
  }

  function syncNav(tab) {
    const targetHash = tab === "projetos"
      ? "#dominialidade-projetos"
      : (tab === "dominial" ? "#dominialidade-dominial" : "#dominialidade-geral");
    document.querySelectorAll("#topbar-nav a").forEach(a => {
      if (a.getAttribute("href") === targetHash) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  window.addEventListener("DOMContentLoaded", () => {
    const sel = document.getElementById("theme-select");
    if (sel) {
      sel.value = document.documentElement.dataset.theme || "light";
      sel.addEventListener("change", ev => applyTheme(ev.target.value));
    }
    loadJson("./data/dominialidade/meta.json").then(meta => {
      const el = document.getElementById("public-updated");
      if (el && meta?.atualizado_label) {
        el.textContent = `Atualizado em ${meta.atualizado_label}`;
      }
    }).catch(() => {});

    const sub = document.getElementById("dom-cm-sub");
    if (sub) {
      sub.textContent = "Selecione um município acima para visualizar o contorno municipal e a ficha situacional.";
    }
    document.querySelectorAll(".dom-city-legend-bar .ideia-layer-chk").forEach(lbl => {
      const inp = lbl.querySelector("input");
      if (inp && inp.id !== "dom-cm-chk-limite") lbl.hidden = true;
    });

    const mapWrap = document.querySelector("#dom-citymap-card .dom-city-map-wrap");
    if (mapWrap && !document.getElementById("dom-public-note")) {
      const p = document.createElement("p");
      p.id = "dom-public-note";
      p.className = "dom-public-note";
      p.textContent = "Visualização pública: exibe o contorno municipal. Camadas detalhadas de lotes e linhas demarcatórias ficam disponíveis na versão interna.";
      mapWrap.insertAdjacentElement("afterend", p);
    }

    const runRoute = () => {
      const tab = resolveTab();
      syncNav(tab);
      window.geoDominialidade?.ensureLoaded(false, tab);
    };
    window.addEventListener("hashchange", runRoute);
    runRoute();
  });
})();
