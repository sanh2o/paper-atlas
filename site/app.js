/* PaperAtlas client application — strict CSP (script-src 'self', zero inline handlers) */
(function () {
  "use strict";

  const VALID_TABS = new Set(["sanh2o", "papers", "review", "citations", "graph", "candidates"]);

  const CLUSTER_COLORS = {
    META: "#2A343B",
    I: "#C0553A",
    II: "#1A6B6D",
    III: "#B58129",
    IV: "#445B7E",
    V: "#4B7957",
    ext: "#8C8577",
  };

  const CLUSTER_LABELS = {
    META: "META · Synthesis",
    I: "Cluster I · Markets & Self-Play",
    II: "Cluster II · Hydromet & Climate",
    III: "Cluster III · Supply, Urban & Energy",
    IV: "Cluster IV · Institutional & Legal",
    V: "Cluster V · Archaeoastronomy & Lore",
    ext: "External References",
  };

  const VERDICT_META = {
    META: { label: "META", short: "META", cls: "pill-teal", color: "#2A343B" },
    A1_publish_ready: { label: "A1 · Publish Ready", short: "A1", cls: "pill-sage", color: "#4B7957" },
    A2_minor_revision: { label: "A2 · Minor Revision", short: "A2", cls: "pill-teal", color: "#1A6B6D" },
    B_paper_candidate: { label: "B · Paper Candidate", short: "B", cls: "pill-ochre", color: "#B58129" },
    C1_software_artifact: { label: "C1 · Software Artifact", short: "C1", cls: "pill-indigo", color: "#445B7E" },
    C2_museum_or_exploratory: { label: "C2 · Museum / Exploratory", short: "C2", cls: "pill-terracotta", color: "#C0553A" },
  };

  const AXIS_DEFS = [
    { key: "empirical_grounding", short: "Emp", label: "Empirical Grounding", color: "#1A6B6D" },
    { key: "methodological_rigor", short: "Rig", label: "Methodological Rigor", color: "#445B7E" },
    { key: "novelty_vs_literature", short: "Nov", label: "Novelty vs Literature", color: "#C0553A" },
    { key: "reproducibility", short: "Rep", label: "Reproducibility", color: "#4B7957" },
    { key: "significance", short: "Sig", label: "Significance", color: "#B58129" },
    { key: "manuscript_completeness", short: "Cmp", label: "Completeness", color: "#5F6B74" },
  ];

  const TYPE_LABELS = {
    internal_paper: "Internal Paper",
    external_paper: "External Paper",
    statute_standard: "Statute / Standard",
    dataset_source: "Dataset / Source",
    web_other: "Web / Other",
  };

  const state = {
    data: null,
    paperMap: new Map(),
    citeMap: new Map(),
    activeTab: "sanh2o",
    expandedPaperIds: new Set(),
    graphSim: null,
    graphRendered: false,
    lockedNodeId: null,
    reviewRendered: false,
  };

  function cleanTex(val) {
    return String(val == null ? "" : val)
      .replace(/\\noindent\s*/g, "")
      .replace(/\\begin\{(?:itemize|enumerate)\}/g, "")
      .replace(/\\end\{(?:itemize|enumerate)\}/g, "")
      .replace(/\\item\s+/g, "• ")
      .replace(/\\verdictAone\b/g, "A1")
      .replace(/\\verdictAtwo\b/g, "A2")
      .replace(/\\verdictB\b/g, "B")
      .replace(/\\verdictCone\b/g, "C1")
      .replace(/\\verdictCtwo\b/g, "C2")
      .replace(/\\(?:textbf|emph|textit|texttt)\{([^}]*)\}/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(u) {
    if (!u || typeof u !== "string") return "";
    const trimmed = u.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^(?:papers\/|\/)[A-Za-z0-9._\-\/#?&=]+$/.test(trimmed)) return trimmed;
    return "";
  }

  function fmtNum(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return "0";
    return num.toLocaleString("en-US");
  }

  function verdictInfo(v) {
    return VERDICT_META[v] || { label: v || "Unrated", short: v || "?", cls: "pill-slate", color: "#6C767E" };
  }

  function clusterColor(c) {
    return CLUSTER_COLORS[c] || "#6C767E";
  }

  function paperHygiene(paper) {
    const outgoing = Array.isArray(paper.outgoing_citations) ? paper.outgoing_citations : [];
    const inlineCount = outgoing.filter((o) => o.is_inline).length;
    const bibOnlyCount = outgoing.length - inlineCount;
    let flagged = 0;
    for (const o of outgoing) {
      const c = state.citeMap.get(o.cite_id);
      if (c && c.quality_flag && c.quality_flag !== "clean") flagged++;
    }
    return { total: outgoing.length, inlineCount, bibOnlyCount, flagged };
  }

  function showTooltip(evt, kicker, title, metaHtml) {
    const tt = document.getElementById("atlas-tooltip");
    if (!tt) return;
    tt.innerHTML =
      `<div class="tt-head">${esc(kicker)}</div>` +
      `<div class="tt-title">${esc(title)}</div>` +
      (metaHtml ? `<div class="tt-meta">${metaHtml}</div>` : "");
    tt.hidden = false;
    moveTooltip(evt);
  }

  function moveTooltip(evt) {
    const tt = document.getElementById("atlas-tooltip");
    if (!tt || tt.hidden) return;
    const pad = 14;
    const rect = tt.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    if (x + rect.width > window.innerWidth - 10) x = evt.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = evt.clientY - rect.height - pad;
    tt.style.left = Math.max(8, x) + "px";
    tt.style.top = Math.max(8, y) + "px";
  }

  function hideTooltip() {
    const tt = document.getElementById("atlas-tooltip");
    if (tt) tt.hidden = true;
  }

  /* ---------- Routing ---------- */

  function setTab(tabId, updateHash) {
    const target = VALID_TABS.has(tabId) ? tabId : "sanh2o";
    state.activeTab = target;
    document.querySelectorAll(".tab-link").forEach((a) => {
      a.classList.toggle("is-active", a.dataset.tab === target);
    });
    document.querySelectorAll(".tab-panel").forEach((sec) => {
      const match = sec.id === "tab-" + target;
      sec.classList.toggle("is-active", match);
      sec.hidden = !match;
    });
    if (updateHash && window.location.hash !== "#" + target) {
      history.replaceState(null, "", "#" + target);
    }
    if (state.data) {
      if (target === "review") {
        renderReviewHorizon();
      } else if (target === "graph") {
        renderGraph();
      }
    }
  }

  /* ---------- PDF Modal ---------- */

  function openPdfModal(url, title, kicker) {
    const clean = safeUrl(url);
    if (!clean) return;
    document.getElementById("pdf-modal-title").textContent = title || "Document PDF";
    document.getElementById("pdf-modal-kicker").textContent = kicker || "Inline PDF Reader";
    document.getElementById("pdf-modal-newtab").href = clean;
    document.getElementById("pdf-modal-download").href = clean;
    document.getElementById("pdf-modal-download").setAttribute("download", clean.split("/").pop() || "paper.pdf");
    document.getElementById("pdf-modal-frame").src = clean;
    document.getElementById("pdf-modal-backdrop").hidden = false;
  }

  function closePdfModal() {
    const bg = document.getElementById("pdf-modal-backdrop");
    if (bg.hidden) return;
    bg.hidden = true;
    document.getElementById("pdf-modal-frame").src = "about:blank";
  }

  /* ---------- Persistent Backlink Inspector Drawer ---------- */

  function openDrawerShell(kicker, title) {
    document.getElementById("drawer-kicker").textContent = kicker;
    document.getElementById("drawer-title").textContent = title;
    document.getElementById("drawer-backdrop").hidden = false;
    const dr = document.getElementById("inspector-drawer");
    dr.classList.add("is-open");
    dr.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    document.getElementById("drawer-backdrop").hidden = true;
    const dr = document.getElementById("inspector-drawer");
    dr.classList.remove("is-open");
    dr.setAttribute("aria-hidden", "true");
  }

  function openCitationInspector(citeId) {
    const c = state.citeMap.get(citeId);
    if (!c) return;
    const typeLabel = TYPE_LABELS[c.type] || c.type || "Reference";
    const qualityPill =
      c.quality_flag && c.quality_flag !== "clean"
        ? `<span class="pill pill-terracotta">Flag: ${esc(c.quality_flag)}</span>`
        : c.verified
          ? `<span class="pill pill-sage">Verified</span>`
          : `<span class="pill pill-ochre">Unverified</span>`;

    const links = [];
    if (c.doi) {
      const doiUrl = /^https?:/i.test(c.doi) ? c.doi : "https://doi.org/" + c.doi;
      const s = safeUrl(doiUrl);
      if (s) links.push(`<a class="btn btn-secondary btn-sm" href="${esc(s)}" target="_blank" rel="noopener">DOI: ${esc(c.doi)} &nearr;</a>`);
    }
    if (c.arxiv) {
      const arxId = String(c.arxiv).replace(/^arXiv:/i, "").trim();
      const s = safeUrl("https://arxiv.org/abs/" + arxId);
      if (s) links.push(`<a class="btn btn-secondary btn-sm" href="${esc(s)}" target="_blank" rel="noopener">arXiv:${esc(arxId)} &nearr;</a>`);
    }
    if (c.url) {
      const s = safeUrl(c.url);
      if (s) links.push(`<a class="btn btn-secondary btn-sm" href="${esc(s)}" target="_blank" rel="noopener">Open URL &nearr;</a>`);
    }
    if (c.target_paper_id && state.paperMap.has(c.target_paper_id)) {
      const tp = state.paperMap.get(c.target_paper_id);
      links.push(`<button type="button" class="btn btn-primary btn-sm" data-open-paper="${esc(tp.id)}">Open Paper Dossier</button>`);
      if (tp.pdf_url) {
        links.push(`<button type="button" class="btn btn-secondary btn-sm" data-open-pdf="${esc(tp.pdf_url)}" data-pdf-title="${esc(tp.title)}">Read PDF</button>`);
      }
    }

    const citedBy = Array.isArray(c.cited_by) ? c.cited_by : [];
    const blHtml = citedBy.length
      ? citedBy
          .map((bl) => {
            const p = state.paperMap.get(bl.paper_id);
            const badge = bl.is_inline
              ? `<span class="pill pill-teal">Inline cite</span>`
              : `<span class="pill pill-ochre">Bib listing</span>`;
            const pdfBtn = p && p.pdf_url
              ? `<button type="button" class="btn-chip" data-open-pdf="${esc(p.pdf_url)}" data-pdf-title="${esc(p.title)}">PDF</button>`
              : "";
            const paperBtn = p
              ? `<button type="button" class="btn-chip" data-open-paper="${esc(p.id)}">Paper</button>`
              : "";
            return (
              `<div class="backlink-card${bl.is_inline ? "" : " is-bib-only"}">` +
              `<div class="backlink-head">` +
              `<span class="backlink-paper">${esc(bl.paper_title || bl.paper_id)}</span>${badge}` +
              `</div>` +
              `<div class="mono-muted">Sec: ${esc(bl.section || "Bibliography")} &middot; Key: <code>${esc(bl.raw_key || "")}</code></div>` +
              (bl.context ? `<p class="backlink-context">&ldquo;${esc(cleanTex(bl.context))}&rdquo;</p>` : "") +
              `<div class="chip-wrap">${paperBtn}${pdfBtn}</div>` +
              `</div>`
            );
          })
          .join("")
      : `<p class="meta-line">No corpus backlinks recorded for this entry.</p>`;

    const coCited = (Array.isArray(c.co_cited_with) ? c.co_cited_with : []).slice(0, 12);
    const coHtml = coCited.length
      ? `<div class="chip-wrap">` +
        coCited
          .map((co) => {
            const cc = state.citeMap.get(co.cite_id);
            const label = cc ? (cc.authors ? cc.authors.split(/[,&;]/)[0].trim() : "") + (cc.year ? " " + cc.year : "") : co.cite_id;
            const shortLbl = (label || co.cite_id).slice(0, 26);
            return `<button type="button" class="btn-chip" data-open-cite="${esc(co.cite_id)}" title="${esc(cc ? cc.title : co.cite_id)}">${esc(shortLbl)} (${esc(co.count)})</button>`;
          })
          .join("") +
        `</div>`
      : `<p class="meta-line">None recorded.</p>`;

    const bibBlock = c.bibtex
      ? `<div class="drawer-section">` +
        `<div class="card-bar">` +
        `<span class="mono-label">BIBTEX ENTRY</span>` +
        `<button type="button" class="btn-chip" data-copy-bib="${esc(c.cite_id)}">Copy BibTeX</button>` +
        `</div>` +
        `<pre class="bib-box" id="drawer-bib-text">${esc(c.bibtex)}</pre>` +
        `</div>`
      : "";

    openDrawerShell(`Citation · ${typeLabel}`, c.title || c.cite_id);
    document.getElementById("drawer-body").innerHTML =
      `<div class="drawer-section">` +
      `<div class="chip-wrap">` +
      `<span class="pill pill-indigo">${esc(typeLabel)}</span>` +
      qualityPill +
      `<span class="pill pill-slate">${esc(c.backlink_count || citedBy.length)} backlink${(c.backlink_count || citedBy.length) === 1 ? "" : "s"}</span>` +
      `<span class="pill pill-teal">${esc(c.inline_backlink_count || 0)} inline</span>` +
      `</div>` +
      `<p class="meta-line">${esc(c.authors || "Unknown authors")}${c.year ? " &middot; " + esc(c.year) : ""}${c.venue ? " &middot; <em>" + esc(c.venue) + "</em>" : ""}</p>` +
      (links.length ? `<div class="action-row">${links.join("")}</div>` : "") +
      `</div>` +
      `<div class="drawer-section">` +
      `<h3 class="drawer-sec-title">Cited By Corpus Papers (${citedBy.length})</h3>` +
      blHtml +
      `</div>` +
      `<div class="drawer-section">` +
      `<h3 class="drawer-sec-title">Co-Cited Works</h3>` +
      coHtml +
      `</div>` +
      bibBlock;
  }

  function openPaperInspector(paperId) {
    const p = state.paperMap.get(paperId);
    if (!p) return;
    const vi = verdictInfo(p.verdict);
    const hyg = paperHygiene(p);
    const incoming = Array.isArray(p.incoming_backlinks) ? p.incoming_backlinks : [];
    const outgoing = Array.isArray(p.outgoing_citations) ? p.outgoing_citations : [];

    const actions = [];
    if (p.pdf_url) {
      actions.push(`<button type="button" class="btn btn-primary btn-sm" data-open-pdf="${esc(p.pdf_url)}" data-pdf-title="${esc(p.title)}">Open PDF Reader</button>`);
      actions.push(`<a class="btn btn-secondary btn-sm" href="${esc(safeUrl(p.pdf_url))}" target="_blank" rel="noopener">New Tab &nearr;</a>`);
    }
    if (p.frontdoor_route && safeUrl(p.frontdoor_route)) {
      actions.push(`<a class="btn btn-secondary btn-sm" href="${esc(safeUrl(p.frontdoor_route))}" target="_blank" rel="noopener">FrontDoor App &nearr;</a>`);
    }
    if (p.github_url && safeUrl(p.github_url)) {
      actions.push(`<a class="btn btn-secondary btn-sm" href="${esc(safeUrl(p.github_url))}" target="_blank" rel="noopener">GitHub &nearr;</a>`);
    }

    const scoreRows = AXIS_DEFS.map((ax) => {
      const val = p.scores && Number.isFinite(Number(p.scores[ax.key])) ? Number(p.scores[ax.key]) : null;
      return `<div class="kv-mini"><span>${esc(ax.label)}</span><span class="kv-mini-val">${val == null ? "&mdash;" : val + " / 5"}</span></div>`;
    }).join("");

    const kvn = (Array.isArray(p.key_verified_numbers) ? p.key_verified_numbers : [])
      .map((kv) => `<div class="kv-mini"><span>${esc(kv.label)}</span><span class="kv-mini-val">${esc(kv.value)}</span></div>`)
      .join("");

    const inHtml = incoming.length
      ? incoming
          .map((bl) => {
            const fp = state.paperMap.get(bl.from_paper_id);
            return (
              `<div class="backlink-card${bl.is_inline ? "" : " is-bib-only"}">` +
              `<div class="backlink-head">` +
              `<span class="backlink-paper">${esc(bl.from_paper_title || bl.from_paper_id)}</span>` +
              `<span class="pill ${bl.is_inline ? "pill-teal" : "pill-ochre"}">${bl.is_inline ? "Inline" : "Bib"}</span>` +
              `</div>` +
              `<div class="mono-muted">Sec: ${esc(bl.section || "Synthesis")}</div>` +
              (bl.context ? `<p class="backlink-context">&ldquo;${esc(cleanTex(bl.context))}&rdquo;</p>` : "") +
              `<div class="chip-wrap">` +
              (fp ? `<button type="button" class="btn-chip" data-open-paper="${esc(fp.id)}">Open</button>` : "") +
              (fp && fp.pdf_url ? `<button type="button" class="btn-chip" data-open-pdf="${esc(fp.pdf_url)}" data-pdf-title="${esc(fp.title)}">PDF</button>` : "") +
              `</div></div>`
            );
          })
          .join("")
      : `<p class="meta-line">No incoming internal backlinks recorded.</p>`;

    const outHtml = outgoing.length
      ? `<div class="chip-wrap">` +
        outgoing
          .slice(0, 60)
          .map((oc) => {
            const c = state.citeMap.get(oc.cite_id);
            const lbl = c ? (c.title || oc.raw_key || oc.cite_id).slice(0, 32) : oc.raw_key || oc.cite_id;
            return `<button type="button" class="btn-chip" data-open-cite="${esc(oc.cite_id)}" title="${esc(c ? c.title : oc.cite_id)}">${oc.is_inline ? "" : "[bib] "}${esc(lbl)}</button>`;
          })
          .join("") +
        (outgoing.length > 60 ? `<span class="mono-muted">+${outgoing.length - 60} more</span>` : "") +
        `</div>`
      : `<p class="meta-line">Zero outgoing references extracted.</p>`;

    openDrawerShell(`Paper · Cluster ${p.cluster}`, p.title);
    document.getElementById("drawer-body").innerHTML =
      `<div class="drawer-section">` +
      `<div class="chip-wrap">` +
      `<span class="pill ${vi.cls}">${esc(vi.label)}</span>` +
      `<span class="pill pill-slate">Public</span>` +
      `<span class="pill pill-slate">${esc(p.page_count || 0)} pp &middot; ${fmtNum(p.word_count || 0)} w</span>` +
      `</div>` +
      `<p class="meta-line">${esc(p.project || p.id)} &middot; ${esc(p.domain || "")}${p.date ? " &middot; " + esc(p.date) : ""}</p>` +
      (actions.length ? `<div class="action-row">${actions.join("")}</div>` : "") +
      `</div>` +
      (p.headline_finding
        ? `<div class="drawer-section"><h3 class="drawer-sec-title">Headline Verified Result</h3><p class="cand-text">${esc(p.headline_finding)}</p></div>`
        : "") +
      (!p.is_meta_paper
        ? `<div class="drawer-section"><h3 class="drawer-sec-title">6-Axis Score (${Number(p.composite_score || 0).toFixed(2)} / 5)</h3><div class="kv-mini-list">${scoreRows}</div></div>`
        : "") +
      (kvn ? `<div class="drawer-section"><h3 class="drawer-sec-title">Key Verified Numbers</h3><div class="kv-mini-list">${kvn}</div></div>` : "") +
      (p.why_publish_worthy
        ? `<div class="drawer-section"><h3 class="drawer-sec-title">Why Publish-Worthy</h3><p class="cand-text">${esc(p.why_publish_worthy)}</p></div>`
        : "") +
      (p.external_literature_comparison
        ? `<div class="drawer-section"><h3 class="drawer-sec-title">External Literature Comparison</h3><p class="cand-text">${esc(p.external_literature_comparison)}</p></div>`
        : "") +
      (Array.isArray(p.gaps_before_submission) && p.gaps_before_submission.length
        ? `<div class="drawer-section"><h3 class="drawer-sec-title">Pre-Submission Gaps</h3><ul class="cand-text">${p.gaps_before_submission.map((g) => `<li>${esc(g)}</li>`).join("")}</ul></div>`
        : "") +
      `<div class="drawer-section"><h3 class="drawer-sec-title">Incoming Backlinks (${incoming.length})</h3>${inHtml}</div>` +
      `<div class="drawer-section"><h3 class="drawer-sec-title">Outgoing Citations (${hyg.inlineCount} inline &middot; ${hyg.bibOnlyCount} bib-only)</h3>${outHtml}</div>`;
  }

  /* ---------- Tab 1: sanh2o ---------- */

  function renderSanh2o() {
    const s = state.data.sanh2o || {};
    const st = state.data.stats || {};
    document.getElementById("sanh2o-paper-title").textContent = s.title || "sanh2o Compressed Synthesis Paper";
    document.getElementById("sanh2o-subtitle").textContent =
      `Synthesizing ${st.corpus_papers || 30} formal manuscripts, ${fmtNum(st.total_words || 0)} words, ${fmtNum(st.unique_citations || 0)} unique references, and ${st.tier3_total || 981} Tier 3 quick studies into one verifiable monograph.`;
    document.getElementById("sanh2o-paper-meta").textContent =
      `${s.authors || "sanh2o"} · ${s.date || "December 2026"} · ${s.page_count || "—"} pages · ${fmtNum(s.word_count || 0)} words`;

    const pdfUrl = safeUrl(s.pdf_url || "papers/sanh2o.pdf");
    if (pdfUrl) {
      document.getElementById("sanh2o-open-pdf").href = pdfUrl;
      document.getElementById("sanh2o-dl-pdf").href = pdfUrl;
      const iframe = document.getElementById("sanh2o-iframe");
      if (iframe.getAttribute("src") !== pdfUrl) iframe.src = pdfUrl;
      document.getElementById("sanh2o-pdf-info").textContent = pdfUrl;
    }

    const bibBtn = document.getElementById("sanh2o-dl-bib");
    if (s.bibtex_url && safeUrl(s.bibtex_url)) {
      bibBtn.href = safeUrl(s.bibtex_url);
      bibBtn.hidden = false;
    } else {
      bibBtn.hidden = true;
    }

    const metrics = Array.isArray(s.key_metrics) && s.key_metrics.length
      ? s.key_metrics
      : [
          { label: "Canonical Papers", value: String(st.corpus_papers || 30) },
          { label: "PDFs Bundled", value: String(st.pdfs_available || 0) },
          { label: "Unique Citations", value: fmtNum(st.unique_citations || 0) },
          { label: "Internal Backlinks", value: fmtNum(st.internal_backlinks || 0) },
          { label: "Shared External", value: fmtNum(st.shared_external_citations || 0) },
          { label: "Tier 3 Studies", value: fmtNum(st.tier3_total || 981) },
        ];
    document.getElementById("sanh2o-metrics").innerHTML = metrics
      .map((m) => `<div class="exec-metric-box"><div class="exec-metric-val">${esc(m.value)}</div><div class="exec-metric-lbl">${esc(m.label)}</div></div>`)
      .join("");

    document.getElementById("sanh2o-abstract").textContent = cleanTex(s.abstract) || "Abstract loaded once sanh2o.tex is compiled.";

    const secs = Array.isArray(s.sections) ? s.sections : [];
    document.getElementById("sanh2o-sections").innerHTML = secs.length
      ? secs
          .map((sec) => {
            const cids = Array.isArray(sec.cite_ids) ? sec.cite_ids : [];
            const chips = cids
              .map((cid) => {
                const c = state.citeMap.get(cid);
                const lbl = c
                  ? (c.target_paper_id || (c.authors ? c.authors.split(/[,&;]/)[0].trim() : "") + (c.year ? " " + c.year : "") || cid)
                  : cid;
                return `<button type="button" class="btn-chip" data-open-cite="${esc(cid)}" title="${esc(c ? c.title : cid)}">${esc(lbl.slice(0, 28))}</button>`;
              })
              .join("");
            return (
              `<div class="outline-item">` +
              `<div class="outline-head"><span class="outline-num">${esc(sec.number || "")}</span><span>${esc(sec.title || "")}</span></div>` +
              (sec.summary ? `<p class="outline-summary">${esc(sec.summary)}</p>` : "") +
              (chips ? `<div class="chip-wrap">${chips}</div>` : "") +
              `</div>`
            );
          })
          .join("")
      : `<p class="meta-line">Section outline pending compilation.</p>`;

    const fp = s.external_corpus_footprint || {};
    const fpBody = document.getElementById("sanh2o-footprint-body");
    if (fp && (fp.findings || (fp.queries_run && fp.queries_run.length))) {
      const qList = Array.isArray(fp.queries_run) && fp.queries_run.length
        ? `<div class="mono-label">Queries Run</div><ul class="footprint-queries">${fp.queries_run.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>`
        : "";
      fpBody.innerHTML = `<p>${esc(fp.findings || "")}</p>${qList}`;
    } else {
      fpBody.innerHTML = `<p>External web &amp; indexation audit notes will appear here when published in <code>atlas_data.json</code>.</p>`;
    }
  }

  /* ---------- Tab 2: Papers Library ---------- */

  function miniMeterSvg(scores) {
    if (!scores) return "";
    const barW = 28;
    const gap = 6;
    const totalW = AXIS_DEFS.length * barW + (AXIS_DEFS.length - 1) * gap;
    const rects = AXIS_DEFS.map((ax, i) => {
      const val = Math.max(0, Math.min(5, Number(scores[ax.key] || 0)));
      const h = Math.round((val / 5) * 16);
      const x = i * (barW + gap);
      return (
        `<rect x="${x}" y="0" width="${barW}" height="16" rx="2" fill="#E1DCD1"></rect>` +
        `<rect x="${x}" y="${16 - h}" width="${barW}" height="${h}" rx="2" fill="${ax.color}"></rect>` +
        `<text x="${x + barW / 2}" y="26" text-anchor="middle" font-size="8.5" font-family="monospace" fill="#5A646C">${ax.short}</text>`
      );
    }).join("");
    return `<svg viewBox="0 0 ${totalW} 28" aria-label="Six-axis score meter">${rects}</svg>`;
  }

  function renderPapers() {
    const q = document.getElementById("papers-search").value.trim().toLowerCase();
    const cluster = document.getElementById("papers-cluster").value;
    const verdict = document.getElementById("papers-verdict").value;
    const audience = document.getElementById("papers-audience").value;
    const hasPdf = document.getElementById("papers-has-pdf").checked;

    const list = state.data.papers.filter((p) => {
      if (cluster && p.cluster !== cluster) return false;
      if (verdict && p.verdict !== verdict) return false;
      if (audience && p.audience !== audience) return false;
      if (hasPdf && !p.pdf_url) return false;
      if (q) {
        const hay = [p.id, p.project, p.title, p.headline_finding, p.domain, (p.target_venues || []).join(" ")].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById("papers-count").textContent = `${list.length} of ${state.data.papers.length}`;
    const grid = document.getElementById("papers-grid");
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">No manuscripts match the current filters.</div>`;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const vi = verdictInfo(p.verdict);
        const incoming = Array.isArray(p.incoming_backlinks) ? p.incoming_backlinks : [];
        const citedBySanh2o = incoming.some((b) => b.from_paper_id === "sanh2o");
        const hyg = paperHygiene(p);
        const pdfBtn = p.pdf_url
          ? `<button type="button" class="btn btn-primary btn-sm" data-open-pdf="${esc(p.pdf_url)}" data-pdf-title="${esc(p.title)}">Read PDF</button>`
          : `<span class="pill pill-slate">${esc(p.pdf_status || "no PDF")}</span>`;
        const fdBtn = p.frontdoor_route && safeUrl(p.frontdoor_route)
          ? `<a class="btn-chip" href="${esc(safeUrl(p.frontdoor_route))}" target="_blank" rel="noopener">FrontDoor &nearr;</a>`
          : "";
        const pgBtn = p.pages_url && safeUrl(p.pages_url)
          ? `<a class="btn-chip" href="${esc(safeUrl(p.pages_url))}" target="_blank" rel="noopener">Pages &nearr;</a>`
          : "";
        const ghBtn = p.github_url && safeUrl(p.github_url)
          ? `<a class="btn-chip" href="${esc(safeUrl(p.github_url))}" target="_blank" rel="noopener">GitHub &nearr;</a>`
          : "";
        const inBadge = citedBySanh2o
          ? `<span class="pill pill-teal">Cited by sanh2o</span>`
          : incoming.length
            ? `<span class="pill pill-slate">${incoming.length} in</span>`
            : "";

        return (
          `<article class="folio-card${p.is_meta_paper ? " is-meta" : ""}">` +
          `<div class="folio-top">` +
          `<div class="folio-badges">` +
          `<span class="pill pill-slate">${esc(p.cluster === "META" ? "META" : "C" + p.cluster)}</span>` +
          `<span class="pill ${vi.cls}">${esc(vi.short)}</span>` +
          `<span class="pill pill-slate">Public</span>` +
          inBadge +
          `</div>` +
          `<span class="mono-muted">${esc(p.page_count || 0)} pp &middot; ${fmtNum(p.word_count || 0)} w</span>` +
          `</div>` +
          `<h3 class="folio-title">${esc(p.title)}</h3>` +
          `<div class="folio-meta">${esc(p.project || p.id)} &middot; ${esc(p.domain || p.shelf || "")}</div>` +
          (p.headline_finding ? `<p class="folio-finding">${esc(p.headline_finding)}</p>` : "") +
          (!p.is_meta_paper
            ? `<div class="axis-meter">${miniMeterSvg(p.scores)}<span class="axis-score-num">${Number(p.composite_score || 0).toFixed(2)}</span></div>`
            : "") +
          `<div class="folio-links">` +
          pdfBtn +
          `<button type="button" class="btn-chip" data-open-paper="${esc(p.id)}">Dossier &amp; Backlinks (${incoming.length}/${hyg.total})</button>` +
          fdBtn +
          pgBtn +
          ghBtn +
          `</div>` +
          `</article>`
        );
      })
      .join("");
  }

  /* ---------- Tab 3: Publish-Worthiness Review ---------- */

  function renderReviewSummary() {
    const corpus = state.data.papers.filter((p) => !p.is_meta_paper);
    const counts = {};
    for (const p of corpus) counts[p.verdict] = (counts[p.verdict] || 0) + 1;
    const order = ["A1_publish_ready", "A2_minor_revision", "B_paper_candidate", "C1_software_artifact", "C2_museum_or_exploratory"];
    document.getElementById("review-verdict-strip").innerHTML = order
      .map((v) => {
        const info = verdictInfo(v);
        return (
          `<div class="verdict-tile">` +
          `<div><div class="verdict-tile-lbl">${esc(info.label)}</div></div>` +
          `<div class="verdict-tile-num">${counts[v] || 0}</div>` +
          `</div>`
        );
      })
      .join("");

    document.getElementById("horizon-legend").innerHTML = AXIS_DEFS.map(
      (ax) => `<span class="legend-item"><span class="legend-swatch" style="background:${ax.color}"></span>${esc(ax.short)} (${esc(ax.label.split(" ")[0])})</span>`
    ).join("");
  }

  function renderReviewHorizon() {
    const container = document.getElementById("review-horizon-chart");
    if (!container || typeof window.d3 === "undefined") return;
    const d3 = window.d3;
    const rows = state.data.papers
      .filter((p) => !p.is_meta_paper)
      .slice()
      .sort((a, b) => Number(b.composite_score || 0) - Number(a.composite_score || 0));

    const margin = { top: 24, right: 64, bottom: 26, left: 215 };
    const rowH = 22;
    const width = Math.max(760, container.clientWidth ? container.clientWidth - 28 : 960);
    const innerW = width - margin.left - margin.right;
    const innerH = rows.length * rowH;
    const height = innerH + margin.top + margin.bottom;

    container.innerHTML = "";
    const svg = d3
      .select(container)
      .append("svg")
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height)
      .attr("role", "img")
      .attr("aria-label", "Six-axis publish-worthiness horizon chart across 29 public corpus manuscripts");

    const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
    const x = d3.scaleLinear().domain([0, 30]).range([0, innerW]);
    const y = d3.scaleBand().domain(rows.map((r) => r.id)).range([0, innerH]).padding(0.24);

    // Subtle gridlines for stacked 6-axis total (max 30 = mean 5.0)
    [6, 12, 18, 24, 30].forEach((tick) => {
      g.append("line")
        .attr("x1", x(tick))
        .attr("x2", x(tick))
        .attr("y1", 0)
        .attr("y2", innerH)
        .attr("stroke", "#D3CEC2")
        .attr("stroke-dasharray", tick === 24 ? "4,2" : "2,3");
      g.append("text")
        .attr("x", x(tick))
        .attr("y", -8)
        .attr("text-anchor", "middle")
        .attr("font-family", "monospace")
        .attr("font-size", 10)
        .attr("fill", "#6C767E")
        .text((tick / 6).toFixed(1));
    });

    const rowG = g
      .selectAll(".hz-row")
      .data(rows)
      .join("g")
      .attr("class", "hz-row")
      .attr("transform", (d) => `translate(0,${y(d.id)})`)
      .style("cursor", "pointer")
      .on("click", (_, d) => openPaperInspector(d.id))
      .on("mouseenter", (evt, d) => {
        const vi = verdictInfo(d.verdict);
        const breakdown = AXIS_DEFS.map((ax) => `${ax.short}: ${d.scores ? d.scores[ax.key] : "?"}`).join(" · ");
        showTooltip(evt, `Cluster ${d.cluster} · ${vi.short}`, d.title, `${breakdown}<br>Composite: ${Number(d.composite_score || 0).toFixed(2)} / 5.00`);
      })
      .on("mousemove", moveTooltip)
      .on("mouseleave", hideTooltip);

    rowG
      .append("text")
      .attr("x", -8)
      .attr("y", y.bandwidth() / 2 + 4)
      .attr("text-anchor", "end")
      .attr("font-family", "monospace")
      .attr("font-size", 11)
      .attr("fill", "#1F272D")
      .text((d) => (d.id.length > 27 ? d.id.slice(0, 26) + "…" : d.id));

    rowG.each(function (d) {
      const sel = d3.select(this);
      let acc = 0;
      for (const ax of AXIS_DEFS) {
        const val = Math.max(0, Math.min(5, Number(d.scores && d.scores[ax.key] || 0)));
        sel
          .append("rect")
          .attr("x", x(acc))
          .attr("y", 0)
          .attr("width", Math.max(0, x(val) - 1))
          .attr("height", y.bandwidth())
          .attr("rx", 1.5)
          .attr("fill", ax.color);
        acc += val;
      }
      const vi = verdictInfo(d.verdict);
      sel
        .append("text")
        .attr("x", x(acc) + 6)
        .attr("y", y.bandwidth() / 2 + 4)
        .attr("font-family", "monospace")
        .attr("font-size", 10.5)
        .attr("font-weight", 700)
        .attr("fill", vi.color)
        .text(`${Number(d.composite_score || 0).toFixed(2)} ${vi.short}`);
    });

    state.reviewRendered = true;
  }

  function renderReviewTable() {
    const q = document.getElementById("review-search").value.trim().toLowerCase();
    const sortBy = document.getElementById("review-sort").value;

    let rows = state.data.papers.filter((p) => !p.is_meta_paper);
    if (q) {
      rows = rows.filter((p) => {
        const hay = [p.id, p.title, p.cluster, p.verdict, (p.target_venues || []).join(" "), (p.gaps_before_submission || []).join(" ")].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    rows.sort((a, b) => {
      if (sortBy === "composite_asc") return Number(a.composite_score || 0) - Number(b.composite_score || 0);
      if (sortBy === "cluster") return String(a.cluster).localeCompare(String(b.cluster)) || Number(b.composite_score || 0) - Number(a.composite_score || 0);
      if (sortBy === "pages_desc") return Number(b.page_count || 0) - Number(a.page_count || 0);
      if (sortBy === "cites_desc") return (b.outgoing_citations || []).length - (a.outgoing_citations || []).length;
      if (sortBy === "title") return String(a.title).localeCompare(String(b.title));
      return Number(b.composite_score || 0) - Number(a.composite_score || 0);
    });

    document.getElementById("review-count").textContent = `${rows.length} manuscripts`;
    const tbody = document.getElementById("review-tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="12" class="empty-state">No rows match your filter.</td></tr>`;
      return;
    }

    const html = [];
    for (const p of rows) {
      const vi = verdictInfo(p.verdict);
      const sc = p.scores || {};
      const hyg = paperHygiene(p);
      const isExp = state.expandedPaperIds.has(p.id);
      const hygBadges = [];
      if (hyg.total === 0) hygBadges.push(`<span class="pill pill-terracotta">0 refs</span>`);
      else if (hyg.inlineCount === 0) hygBadges.push(`<span class="pill pill-ochre">0 inline</span>`);
      if (hyg.flagged > 0) hygBadges.push(`<span class="pill pill-terracotta">${hyg.flagged} flag</span>`);
      if (!hygBadges.length) hygBadges.push(`<span class="pill pill-sage">${hyg.inlineCount} inline</span>`);

      html.push(
        `<tr data-toggle-dossier="${esc(p.id)}" class="${isExp ? "is-expanded" : ""}">` +
        `<td><div class="ref-title-cell">${esc(p.id)}</div><div class="ref-sub-cell">${esc(p.title.slice(0, 68))}${p.title.length > 68 ? "&hellip;" : ""}</div></td>` +
        `<td><span class="pill pill-slate">C${esc(p.cluster)}</span></td>` +
        `<td><span class="pill ${vi.cls}">${esc(vi.short)}</span></td>` +
        AXIS_DEFS.map((ax) => `<td class="num">${esc(sc[ax.key] ?? "&mdash;")}</td>`).join("") +
        `<td class="num"><strong>${Number(p.composite_score || 0).toFixed(2)}</strong></td>` +
        `<td>${esc((p.target_venues && p.target_venues[0]) || "—")}</td>` +
        `<td><div class="chip-wrap">${hygBadges.join("")}</div></td>` +
        `</tr>`
      );

      if (isExp) {
        const gaps = (p.gaps_before_submission || []).map((g) => `<li>${esc(g)}</li>`).join("") || "<li>None listed.</li>";
        const venues = (p.target_venues || []).map((v) => `<span class="pill pill-indigo">${esc(v)}</span>`).join(" ");
        const kvns = (p.key_verified_numbers || [])
          .map((kv) => `<div class="kv-mini"><span>${esc(kv.label)}</span><span class="kv-mini-val">${esc(kv.value)}</span></div>`)
          .join("");
        html.push(
          `<tr class="dossier-row"><td class="dossier-cell" colspan="12">` +
          `<div class="dossier-grid">` +
          `<div class="dossier-block"><h4>Why Publish-Worthy</h4><p>${esc(p.why_publish_worthy || "—")}</p>` +
          `<div class="action-row" style="margin-top:8px">` +
          (p.pdf_url ? `<button type="button" class="btn btn-primary btn-sm" data-open-pdf="${esc(p.pdf_url)}" data-pdf-title="${esc(p.title)}">Read PDF</button>` : "") +
          `<button type="button" class="btn btn-secondary btn-sm" data-open-paper="${esc(p.id)}">Open Backlinks</button>` +
          `</div></div>` +
          `<div class="dossier-block"><h4>External Literature Comparison</h4><p>${esc(p.external_literature_comparison || "—")}</p>` +
          (venues ? `<div class="chip-wrap" style="margin-top:8px">${venues}</div>` : "") +
          `</div>` +
          `<div class="dossier-block"><h4>Pre-Submission Gaps</h4><ul>${gaps}</ul></div>` +
          `<div class="dossier-block"><h4>Key Verified Numbers</h4><div class="kv-mini-list">${kvns || "<p>—</p>"}</div></div>` +
          `</div></td></tr>`
        );
      }
    }
    tbody.innerHTML = html.join("");
  }

  /* ---------- Tab 4: Citations & Backlinks ---------- */

  function renderCitations() {
    const q = document.getElementById("cite-search").value.trim().toLowerCase();
    const type = document.getElementById("cite-type").value;
    const minBl = Number(document.getElementById("cite-min-bl").value || 0);
    const quality = document.getElementById("cite-quality").value;
    const inlineOnly = document.getElementById("cite-inline-only").checked;

    const list = state.data.citations
      .filter((c) => {
        if (type && c.type !== type) return false;
        const blCount = Number(c.backlink_count || (c.cited_by ? c.cited_by.length : 0));
        const inCount = Number(c.inline_backlink_count || 0);
        if (blCount < minBl) return false;
        if (inlineOnly && inCount < 1) return false;
        if (quality === "verified" && (!c.verified || (c.quality_flag && c.quality_flag !== "clean"))) return false;
        if (quality === "flagged" && (!c.quality_flag || c.quality_flag === "clean") && c.verified) return false;
        if (q) {
          const hay = [c.cite_id, c.title, c.authors, c.venue, c.doi, c.arxiv, c.url].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b.inline_backlink_count || 0) - Number(a.inline_backlink_count || 0) || Number(b.backlink_count || 0) - Number(a.backlink_count || 0));

    document.getElementById("cite-count").textContent = `${list.length} of ${state.data.citations.length}`;
    const tbody = document.getElementById("cite-tbody");
    const shown = list.slice(0, 350);
    if (!shown.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No citations match the current filters.</td></tr>`;
      return;
    }

    tbody.innerHTML = shown
      .map((c) => {
        const typeCls =
          c.type === "internal_paper"
            ? "pill-teal"
            : c.type === "statute_standard"
              ? "pill-indigo"
              : c.type === "dataset_source"
                ? "pill-sage"
                : "pill-slate";
        const qPill =
          c.quality_flag && c.quality_flag !== "clean"
            ? `<span class="pill pill-terracotta">${esc(c.quality_flag)}</span>`
            : c.verified
              ? `<span class="pill pill-sage">clean</span>`
              : `<span class="pill pill-ochre">unverified</span>`;
        const idHint = c.doi ? "doi:" + c.doi : c.arxiv ? "arXiv:" + c.arxiv : c.venue || "";
        return (
          `<tr data-open-cite="${esc(c.cite_id)}">` +
          `<td><div class="ref-title-cell">${esc(c.title || c.cite_id)}</div><div class="ref-sub-cell">${esc(c.authors || "Unknown authors")}</div></td>` +
          `<td><span class="pill ${typeCls}">${esc(TYPE_LABELS[c.type] || c.type)}</span></td>` +
          `<td class="num">${esc(c.year || "—")}</td>` +
          `<td class="mono-muted">${esc(String(idHint).slice(0, 38))}</td>` +
          `<td class="num"><strong>${esc(c.backlink_count || 0)}</strong></td>` +
          `<td class="num">${esc(c.inline_backlink_count || 0)}</td>` +
          `<td>${qPill}</td>` +
          `</tr>`
        );
      })
      .join("");
  }

  /* ---------- Tab 5: D3 Force-Directed Citation Network ---------- */

  function renderGraphLegend() {
    const items = ["META", "I", "II", "III", "IV", "V", "ext"];
    document.getElementById("graph-legend").innerHTML =
      `<div class="legend-inline">` +
      items.map((k) => `<span class="legend-item"><span class="legend-swatch" style="background:${CLUSTER_COLORS[k]}"></span>${esc(CLUSTER_LABELS[k])}</span>`).join("") +
      `</div>`;
  }

  function renderGraph() {
    const stage = document.getElementById("graph-stage");
    if (!stage || typeof window.d3 === "undefined") return;
    const d3 = window.d3;
    const rawGraph = state.data.graph || { nodes: [], edges: [] };
    const clusterFocus = document.getElementById("graph-cluster").value;
    const minDeg = Number(document.getElementById("graph-min-deg").value || 1);
    const showBib = document.getElementById("graph-show-bib").checked;
    const showExt = document.getElementById("graph-show-ext").checked;

    if (state.graphSim) state.graphSim.stop();
    stage.innerHTML = "";

    let edges = rawGraph.edges.filter((e) => {
      if (!showBib && e.is_inline === false) return false;
      return true;
    });

    let nodes = rawGraph.nodes.map((n) => ({ ...n }));
    if (!showExt) {
      nodes = nodes.filter((n) => n.node_type !== "citation");
    }
    const allowedIds = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => allowedIds.has(e.source) && allowedIds.has(e.target));

    if (clusterFocus) {
      const seeds = new Set(nodes.filter((n) => n.group === clusterFocus).map((n) => n.id));
      const neigh = new Set(seeds);
      for (const e of edges) {
        if (seeds.has(e.source)) neigh.add(e.target);
        if (seeds.has(e.target)) neigh.add(e.source);
      }
      nodes = nodes.filter((n) => neigh.has(n.id));
      const nSet = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => nSet.has(e.source) && nSet.has(e.target));
    }

    const degCount = new Map();
    for (const e of edges) {
      degCount.set(e.source, (degCount.get(e.source) || 0) + 1);
      degCount.set(e.target, (degCount.get(e.target) || 0) + 1);
    }
    nodes = nodes.filter((n) => n.node_type === "meta" || (degCount.get(n.id) || 0) >= minDeg);
    const finalIds = new Set(nodes.map((n) => n.id));
    const links = edges.filter((e) => finalIds.has(e.source) && finalIds.has(e.target)).map((e) => ({ ...e }));

    document.getElementById("graph-count").textContent = `${nodes.length} nodes · ${links.length} edges`;

    const width = stage.clientWidth || 1040;
    const height = stage.clientHeight || 620;

    const svg = d3.select(stage).append("svg").attr("viewBox", `0 0 ${width} ${height}`);
    const zoomLayer = svg.append("g");

    const zoom = d3.zoom().scaleExtent([0.28, 3.8]).on("zoom", (evt) => {
      zoomLayer.attr("transform", evt.transform);
    });
    svg.call(zoom);

    const linkSel = zoomLayer
      .append("g")
      .attr("stroke-linecap", "round")
      .selectAll("line")
      .data(links)
      .join("line")
      .attr("stroke", (d) => (d.edge_type === "cites_internal" ? "#1A6B6D" : d.is_inline === false ? "#C9C2B4" : "#8F9AA2"))
      .attr("stroke-opacity", (d) => (d.edge_type === "cites_internal" ? 0.52 : d.is_inline === false ? 0.28 : 0.36))
      .attr("stroke-dasharray", (d) => (d.is_inline === false ? "3,3" : null))
      .attr("stroke-width", (d) => (d.edge_type === "cites_internal" ? 1.5 : 0.9));

    const radiusFor = (d) => {
      if (d.node_type === "meta") return 18;
      if (d.node_type === "paper") return 8 + Math.min(7, (degCount.get(d.id) || 0) * 0.45);
      return 4 + Math.min(5, (degCount.get(d.id) || 0) * 0.45);
    };

    const nodeSel = zoomLayer
      .append("g")
      .selectAll("circle")
      .data(nodes)
      .join("circle")
      .attr("r", radiusFor)
      .attr("fill", (d) => clusterColor(d.group))
      .attr("stroke", "#F2EFE8")
      .attr("stroke-width", (d) => (d.node_type === "meta" ? 2.5 : 1.4))
      .style("cursor", "pointer");

    const labelSel = zoomLayer
      .append("g")
      .selectAll("text")
      .data(nodes.filter((n) => n.node_type !== "citation"))
      .join("text")
      .attr("font-family", "monospace")
      .attr("font-size", (d) => (d.node_type === "meta" ? 12 : 9.5))
      .attr("font-weight", (d) => (d.node_type === "meta" ? 700 : 500))
      .attr("fill", "#1F272D")
      .attr("dx", (d) => radiusFor(d) + 4)
      .attr("dy", 3)
      .style("pointer-events", "none")
      .text((d) => (d.label && d.label.length > 22 ? d.label.slice(0, 21) + "…" : d.label || d.id));

    const applyHighlight = (focusId) => {
      if (!focusId) {
        nodeSel.attr("opacity", 1);
        labelSel.attr("opacity", 0.92);
        linkSel.attr("stroke-opacity", (d) => (d.edge_type === "cites_internal" ? 0.52 : d.is_inline === false ? 0.28 : 0.36));
        return;
      }
      const neigh = new Set([focusId]);
      for (const l of links) {
        const s = typeof l.source === "object" ? l.source.id : l.source;
        const t = typeof l.target === "object" ? l.target.id : l.target;
        if (s === focusId) neigh.add(t);
        if (t === focusId) neigh.add(s);
      }
      nodeSel.attr("opacity", (d) => (neigh.has(d.id) ? 1 : 0.16));
      labelSel.attr("opacity", (d) => (neigh.has(d.id) ? 1 : 0.12));
      linkSel.attr("stroke-opacity", (l) => {
        const s = typeof l.source === "object" ? l.source.id : l.source;
        const t = typeof l.target === "object" ? l.target.id : l.target;
        return s === focusId || t === focusId ? 0.9 : 0.06;
      });
    };

    nodeSel
      .on("mouseenter", (evt, d) => {
        const kind = d.node_type === "meta" ? "Meta-Paper" : d.node_type === "paper" ? `Paper · C${d.group}` : "Citation";
        showTooltip(evt, kind, d.label || d.id, `Degree: ${degCount.get(d.id) || 0}${d.score ? " · Score: " + Number(d.score).toFixed(2) : ""}${d.verdict ? " · " + verdictInfo(d.verdict).short : ""}`);
        if (!state.lockedNodeId) applyHighlight(d.id);
      })
      .on("mousemove", moveTooltip)
      .on("mouseleave", () => {
        hideTooltip();
        if (!state.lockedNodeId) applyHighlight(null);
      })
      .on("click", (evt, d) => {
        evt.stopPropagation();
        state.lockedNodeId = d.id;
        applyHighlight(d.id);
        if (d.node_type === "citation" || state.citeMap.has(d.id)) {
          openCitationInspector(d.id);
        } else if (state.paperMap.has(d.id)) {
          openPaperInspector(d.id);
        }
      });

    svg.on("click", () => {
      state.lockedNodeId = null;
      applyHighlight(null);
    });

    const sim = d3
      .forceSimulation(nodes)
      .force(
        "link",
        d3
          .forceLink(links)
          .id((d) => d.id)
          .distance((d) => (d.edge_type === "cites_internal" ? 95 : 58))
          .strength((d) => (d.edge_type === "cites_internal" ? 0.35 : 0.18))
      )
      .force("charge", d3.forceManyBody().strength((d) => (d.node_type === "meta" ? -420 : d.node_type === "paper" ? -210 : -55)))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force("collision", d3.forceCollide().radius((d) => radiusFor(d) + 4));

    nodeSel.call(
      d3
        .drag()
        .on("start", (evt, d) => {
          if (!evt.active) sim.alphaTarget(0.28).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (evt, d) => {
          d.fx = evt.x;
          d.fy = evt.y;
        })
        .on("end", (evt, d) => {
          if (!evt.active) sim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
    );

    sim.on("tick", () => {
      linkSel
        .attr("x1", (d) => d.source.x)
        .attr("y1", (d) => d.source.y)
        .attr("x2", (d) => d.target.x)
        .attr("y2", (d) => d.target.y);
      nodeSel.attr("cx", (d) => d.x).attr("cy", (d) => d.y);
      labelSel.attr("x", (d) => d.x).attr("y", (d) => d.y);
    });

    document.getElementById("graph-reset-btn").onclick = () => {
      state.lockedNodeId = null;
      applyHighlight(null);
      svg.transition().duration(300).call(zoom.transform, d3.zoomIdentity);
    };

    state.graphSim = sim;
    state.graphRendered = true;
  }

  /* ---------- Tab 6: Corpus & Candidates ---------- */

  function renderCandidates() {
    const st = state.data.stats || {};
    const t3 = st.tier3_total || 981;
    document.getElementById("tier3-count").textContent = fmtNum(t3);
    const cands = Array.isArray(state.data.non_paper_candidates) ? state.data.non_paper_candidates : [];
    const bCount = cands.filter((c) => c.verdict === "B_paper_candidate").length;
    const c1Count = cands.filter((c) => c.verdict === "C1_software_artifact").length;
    const c2Count = cands.filter((c) => c.verdict === "C2_museum_or_exploratory").length;
    document.getElementById("tier3-stats").innerHTML =
      `<div class="exec-metric-box"><div class="exec-metric-val">${bCount}</div><div class="exec-metric-lbl">Tier B Candidates</div></div>` +
      `<div class="exec-metric-box"><div class="exec-metric-val">${c1Count}</div><div class="exec-metric-lbl">C1 Software</div></div>` +
      `<div class="exec-metric-box"><div class="exec-metric-val">${c2Count}</div><div class="exec-metric-lbl">C2 Museum/Lab</div></div>`;

    const q = document.getElementById("cand-search").value.trim().toLowerCase();
    const verdict = document.getElementById("cand-verdict").value;
    const tier = document.getElementById("cand-tier").value;

    const list = cands.filter((c) => {
      if (verdict && c.verdict !== verdict) return false;
      if (tier && String(c.tier) !== String(tier)) return false;
      if (q) {
        const hay = [c.id, c.domain, c.rationale, c.what_needed_for_paper, (c.target_venues || []).join(" ")].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById("cand-count").textContent = `${list.length} of ${cands.length}`;
    const grid = document.getElementById("cand-grid");
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">No non-paper candidates match your filter.</div>`;
      return;
    }

    grid.innerHTML = list
      .map((c) => {
        const vi = verdictInfo(c.verdict);
        const venues = (c.target_venues || []).map((v) => `<span class="pill pill-slate">${esc(v)}</span>`).join(" ");
        const links = [];
        if (c.frontdoor_route && safeUrl(c.frontdoor_route)) {
          links.push(`<a class="btn-chip" href="${esc(safeUrl(c.frontdoor_route))}" target="_blank" rel="noopener">FrontDoor &nearr;</a>`);
        }
        if (c.pages_url && safeUrl(c.pages_url)) {
          links.push(`<a class="btn-chip" href="${esc(safeUrl(c.pages_url))}" target="_blank" rel="noopener">Pages &nearr;</a>`);
        }
        if (c.github_url && safeUrl(c.github_url)) {
          links.push(`<a class="btn-chip" href="${esc(safeUrl(c.github_url))}" target="_blank" rel="noopener">GitHub &nearr;</a>`);
        }
        return (
          `<article class="cand-card">` +
          `<div class="folio-badges">` +
          `<span class="pill ${vi.cls}">${esc(vi.short)}</span>` +
          `<span class="pill pill-slate">Tier ${esc(c.tier || "?")}</span>` +
          `<span class="pill pill-slate">${esc(c.domain || "")}</span>` +
          `</div>` +
          `<h3 class="cand-title">${esc(c.id)}</h3>` +
          `<p class="cand-text">${esc(c.rationale || "")}</p>` +
          (c.what_needed_for_paper ? `<div class="cand-req"><strong>To become a paper:</strong> ${esc(c.what_needed_for_paper)}</div>` : "") +
          (venues ? `<div class="chip-wrap">${venues}</div>` : "") +
          (links.length ? `<div class="chip-wrap">${links.join("")}</div>` : "") +
          `</article>`
        );
      })
      .join("");
  }

  /* ---------- Global Event Wiring (Strict CSP) ---------- */

  function bindEvents() {
    document.querySelectorAll(".tab-link").forEach((a) => {
      a.addEventListener("click", (evt) => {
        evt.preventDefault();
        setTab(a.dataset.tab, true);
      });
    });

    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "").replace(/^#/, "");
      if (VALID_TABS.has(h)) setTab(h, false);
    });

    document.getElementById("drawer-close").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);
    document.getElementById("pdf-modal-close").addEventListener("click", closePdfModal);
    document.getElementById("pdf-modal-backdrop").addEventListener("click", (evt) => {
      if (evt.target.id === "pdf-modal-backdrop") closePdfModal();
    });

    window.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        const pdfBg = document.getElementById("pdf-modal-backdrop");
        if (!pdfBg.hidden) closePdfModal();
        else closeDrawer();
      }
    });

    // Event delegation for inspector chips, PDF modal buttons, copy BibTeX, and table rows
    document.body.addEventListener("click", (evt) => {
      const copyBtn = evt.target.closest("[data-copy-bib]");
      if (copyBtn) {
        const pre = document.getElementById("drawer-bib-text");
        if (pre && navigator.clipboard) {
          navigator.clipboard.writeText(pre.textContent || "").then(() => {
            copyBtn.textContent = "Copied!";
            setTimeout(() => { copyBtn.textContent = "Copy BibTeX"; }, 1400);
          });
        }
        return;
      }

      const pdfBtn = evt.target.closest("[data-open-pdf]");
      if (pdfBtn) {
        evt.stopPropagation();
        openPdfModal(pdfBtn.dataset.openPdf, pdfBtn.dataset.pdfTitle, "Inline Manuscript PDF");
        return;
      }

      const citeEl = evt.target.closest("[data-open-cite]");
      if (citeEl) {
        evt.stopPropagation();
        openCitationInspector(citeEl.dataset.openCite);
        return;
      }

      const paperEl = evt.target.closest("[data-open-paper]");
      if (paperEl) {
        evt.stopPropagation();
        openPaperInspector(paperEl.dataset.openPaper);
        return;
      }

      const dosRow = evt.target.closest("[data-toggle-dossier]");
      if (dosRow && !evt.target.closest("a, button")) {
        const pid = dosRow.dataset.toggleDossier;
        if (state.expandedPaperIds.has(pid)) state.expandedPaperIds.delete(pid);
        else state.expandedPaperIds.add(pid);
        renderReviewTable();
      }
    });

    ["papers-search", "papers-cluster", "papers-verdict", "papers-audience", "papers-has-pdf"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener(el.type === "search" ? "input" : "change", renderPapers);
    });

    ["review-search", "review-sort"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener(el.type === "search" ? "input" : "change", renderReviewTable);
    });

    ["cite-search", "cite-type", "cite-min-bl", "cite-quality", "cite-inline-only"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener(el.type === "search" ? "input" : "change", renderCitations);
    });

    ["graph-cluster", "graph-min-deg", "graph-show-bib", "graph-show-ext"].forEach((id) => {
      document.getElementById(id).addEventListener("change", renderGraph);
    });

    ["cand-search", "cand-verdict", "cand-tier"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener(el.type === "search" ? "input" : "change", renderCandidates);
    });
  }

  /* ---------- Bootstrap ---------- */

  async function init() {
    bindEvents();
    const initialHash = (window.location.hash || "").replace(/^#/, "");
    if (VALID_TABS.has(initialHash)) setTab(initialHash, false);

    try {
      const res = await fetch("data/atlas_data.json", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.data = data;
      state.paperMap = new Map((data.papers || []).map((p) => [p.id, p]));
      state.citeMap = new Map((data.citations || []).map((c) => [c.cite_id, c]));

      const st = data.stats || {};
      document.getElementById("kpi-papers").textContent = fmtNum(st.corpus_papers || (data.papers || []).filter((p) => !p.is_meta_paper).length);
      document.getElementById("kpi-pdfs").textContent = fmtNum(st.pdfs_available || 0);
      document.getElementById("kpi-cites").textContent = fmtNum(st.unique_citations || (data.citations || []).length);
      document.getElementById("kpi-tier3").textContent = fmtNum(st.tier3_total || 981);
      document.getElementById("footer-stamp").textContent = `Data snapshot: ${data.generated_at || "—"}`;

      renderSanh2o();
      renderPapers();
      renderReviewSummary();
      renderReviewTable();
      renderCitations();
      renderGraphLegend();
      renderCandidates();

      if (state.activeTab === "review") renderReviewHorizon();
      if (state.activeTab === "graph") renderGraph();
    } catch (err) {
      const banner = document.getElementById("load-status");
      banner.hidden = false;
      banner.textContent = `Could not load data/atlas_data.json (${err.message}). If the citation graph build is still running, refresh once @citation-graph completes.`;
    }
  }

  init();
})();
