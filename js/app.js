/* =========================================================
   Padaria – Controle de Estoque
   Lê a planilha, calcula os indicadores e desenha as telas.
   Não depende de internet: leitura de .xlsx via JSZip (local)
   e gráficos desenhados em SVG puro.
   ========================================================= */
(() => {
    "use strict";

    /* ---------------------------------------------------------
     1. Utilidades
     --------------------------------------------------------- */
    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];

    const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
    const nf2 = new Intl.NumberFormat("pt-BR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const fmt = (n) => nf.format(n);
    const pct = (n, total) =>
        (total ? nf2.format((n / total) * 100) : "0,00") + "%";

    const esc = (s) =>
        String(s ?? "").replace(
            /[&<>"']/g,
            (c) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;",
                })[c],
        );

    const round2 = (n) => Math.round(n * 100) / 100;
    const norm = (s) =>
        String(s ?? "")
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
    const trunc = (s, n) =>
        s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
    const porNome = (a, b) => a.localeCompare(b, "pt-BR");

    const STORAGE_KEY = "padaria-estoque-v1";

    /* ---------------------------------------------------------
     2. Leitura de arquivos (xlsx e csv)
     --------------------------------------------------------- */
    const colIndex = (ref) => {
        const letras = (ref.match(/^[A-Z]+/i) || ["A"])[0].toUpperCase();
        let n = 0;
        for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
        return n - 1;
    };

    async function lerXlsx(buffer) {
        if (typeof JSZip === "undefined")
            throw new Error("Biblioteca de leitura (JSZip) não carregou.");
        let zip;
        try {
            zip = await JSZip.loadAsync(buffer);
        } catch {
            throw new Error("Esse arquivo não parece ser um .xlsx válido.");
        }

        const texto = async (caminho) => {
            const f = zip.file(caminho);
            return f ? f.async("string") : null;
        };
        const xml = (s) =>
            new DOMParser().parseFromString(s, "application/xml");

        const wbXml = await texto("xl/workbook.xml");
        if (!wbXml)
            throw new Error("Esse arquivo não parece ser um .xlsx válido.");

        // relações: id -> caminho
        const rels = {};
        const relXml = await texto("xl/_rels/workbook.xml.rels");
        if (relXml) {
            for (const r of xml(relXml).getElementsByTagName("Relationship")) {
                rels[r.getAttribute("Id")] = r.getAttribute("Target");
            }
        }

        // textos compartilhados
        const compartilhados = [];
        const ssXml = await texto("xl/sharedStrings.xml");
        if (ssXml) {
            for (const si of xml(ssXml).getElementsByTagName("si")) {
                let t = "";
                for (const no of si.getElementsByTagName("t")) {
                    if (no.parentNode.nodeName === "rPh") continue; // ignora fonético
                    t += no.textContent;
                }
                compartilhados.push(t);
            }
        }

        const abas = [];
        for (const sh of xml(wbXml).getElementsByTagName("sheet")) {
            const nome = sh.getAttribute("name");
            const rid = sh.getAttribute("r:id");
            let alvo = rels[rid];
            if (!alvo) continue;
            alvo = alvo.startsWith("/")
                ? alvo.slice(1)
                : "xl/" + alvo.replace(/^\.\//, "");
            const sXml = await texto(alvo);
            if (!sXml) continue;

            const linhas = [];
            let corrente = 0;
            let maxCol = 0;
            for (const row of xml(sXml).getElementsByTagName("row")) {
                const rAttr = parseInt(row.getAttribute("r"), 10);
                const rIdx = Number.isFinite(rAttr) ? rAttr - 1 : corrente;
                corrente = rIdx + 1;
                const arr = (linhas[rIdx] = linhas[rIdx] || []);
                let seq = 0;
                for (const c of row.getElementsByTagName("c")) {
                    const ref = c.getAttribute("r");
                    const col = ref ? colIndex(ref) : seq;
                    seq = col + 1;
                    const t = c.getAttribute("t");
                    let val = null;
                    if (t === "inlineStr") {
                        val = [...c.getElementsByTagName("t")]
                            .map((n) => n.textContent)
                            .join("");
                    } else {
                        const v = c.getElementsByTagName("v")[0];
                        if (v) {
                            const s = v.textContent;
                            if (t === "s")
                                val = compartilhados[parseInt(s, 10)] ?? null;
                            else if (t === "str" || t === "e") val = s;
                            else if (t === "b") val = s === "1";
                            else {
                                const n = parseFloat(s);
                                val = Number.isNaN(n) ? s : n;
                            }
                        }
                    }
                    arr[col] = val;
                    if (col + 1 > maxCol) maxCol = col + 1;
                }
            }
            // torna denso
            const densas = [];
            for (let i = 0; i < linhas.length; i++) {
                const l = linhas[i] || [];
                const d = new Array(maxCol);
                for (let j = 0; j < maxCol; j++)
                    d[j] = l[j] === undefined ? null : l[j];
                densas.push(d);
            }
            abas.push({ nome, linhas: densas });
        }
        return abas;
    }

    async function lerTextoArquivo(file) {
        const buf = await file.arrayBuffer();
        try {
            return new TextDecoder("utf-8", { fatal: true }).decode(buf);
        } catch {
            return new TextDecoder("windows-1252").decode(buf);
        }
    }

    function lerCsv(texto) {
        texto = texto.replace(/^﻿/, "");
        const primeira = texto.split(/\r?\n/, 1)[0] || "";
        const conta = (ch) => primeira.split(ch).length - 1;
        const sep = [";", "\t", ","].sort((a, b) => conta(b) - conta(a))[0];
        const linhas = [];
        let linha = [],
            campo = "",
            aspas = false;
        for (let i = 0; i < texto.length; i++) {
            const ch = texto[i];
            if (aspas) {
                if (ch === '"' && texto[i + 1] === '"') {
                    campo += '"';
                    i++;
                } else if (ch === '"') aspas = false;
                else campo += ch;
            } else if (ch === '"') aspas = true;
            else if (ch === sep) {
                linha.push(campo);
                campo = "";
            } else if (ch === "\n" || ch === "\r") {
                if (ch === "\r" && texto[i + 1] === "\n") i++;
                linha.push(campo);
                campo = "";
                linhas.push(linha);
                linha = [];
            } else campo += ch;
        }
        if (campo !== "" || linha.length) {
            linha.push(campo);
            linhas.push(linha);
        }
        return linhas.map((l) => l.map((c) => (c === "" ? null : c)));
    }

    /* ---------------------------------------------------------
     3. Interpretação das planilhas -> lista de produtos
     --------------------------------------------------------- */
    const ALIASES = {
        nome: [
            "produto",
            "produtos",
            "item",
            "itens",
            "descricao",
            "nome",
            "material",
            "mercadoria",
        ],
        codigo: ["codexp", "codigo", "cod", "sku", "ean", "codproduto"],
        endereco: [
            "endereco",
            "unidade",
            "local",
            "localizacao",
            "posicao",
            "prateleira",
        ],
        saldo: [
            "saldoatual",
            "saldo",
            "estoqueatual",
            "estoque",
            "atual",
            "quantidade",
            "qtd",
            "qtde",
        ],
        rec: [
            "recomendavel",
            "recomendado",
            "estoqueminimo",
            "minimo",
            "qtdminima",
            "ideal",
        ],
        setor: ["setor", "departamento", "categoria", "deposito"],
    };

    function mapearColunas(linha) {
        const heads = linha.map(norm);
        const usados = new Set();
        const mapa = {};
        for (const campo of Object.keys(ALIASES)) {
            let idx = heads.findIndex(
                (h, j) => h && !usados.has(j) && ALIASES[campo].includes(h),
            );
            if (idx < 0) {
                idx = heads.findIndex(
                    (h, j) =>
                        h &&
                        !usados.has(j) &&
                        ALIASES[campo].some(
                            (a) => a.length >= 5 && h.startsWith(a),
                        ),
                );
            }
            if (idx >= 0) {
                mapa[campo] = idx;
                usados.add(idx);
            }
        }
        return mapa;
    }

    function acharCabecalho(linhas) {
        for (let i = 0; i < Math.min(linhas.length, 25); i++) {
            if (!linhas[i]) continue;
            const mapa = mapearColunas(linhas[i]);
            if (mapa.nome != null && mapa.saldo != null) return { i, mapa };
        }
        return null;
    }

    function paraNumero(v) {
        if (typeof v === "number") return Number.isFinite(v) ? v : 0;
        if (v == null) return 0;
        let s = String(v).trim().replace(/\s/g, "");
        if (!s) return 0;
        if (s.includes(",") && s.includes(".")) {
            s =
                s.lastIndexOf(",") > s.lastIndexOf(".")
                    ? s.replace(/\./g, "").replace(",", ".")
                    : s.replace(/,/g, "");
        } else if (s.includes(",")) s = s.replace(",", ".");
        const n = parseFloat(s);
        return Number.isFinite(n) ? n : 0;
    }

    const limparSetor = (nome) =>
        String(nome || "Geral")
            .replace(/^dep(ósito|osito)?\.?\s*-\s*/i, "")
            .replace(/\s+/g, " ")
            .trim() || "Geral";

    const textoOuNulo = (v) => {
        if (v == null) return null;
        const s = String(v).trim();
        return s === "" || s === "0" ? null : s;
    };

    /** Situação: em falta (zerado e com meta), abaixo, ideal ou acima. */
    function classificar(saldo, rec) {
        const diff = round2(saldo - rec);
        let status;
        if (saldo <= 0 && rec > 0) status = "falta";
        else if (diff < 0) status = "abaixo";
        else if (diff === 0) status = "ideal";
        else status = "acima";
        return { diff, status };
    }

    function lerAba(aba) {
        const cab = acharCabecalho(aba.linhas);
        if (!cab) return null;
        const { i, mapa } = cab;
        const setorAba = limparSetor(aba.nome);
        const out = [];
        for (let r = i + 1; r < aba.linhas.length; r++) {
            const linha = aba.linhas[r];
            if (!linha) continue;
            const nome = textoOuNulo(linha[mapa.nome]);
            if (!nome || /^total/i.test(nome)) continue;
            const brutoSaldo = linha[mapa.saldo];
            const brutoRec = mapa.rec != null ? linha[mapa.rec] : null;
            if (brutoSaldo == null && brutoRec == null) continue; // título de seção
            const saldo = paraNumero(brutoSaldo);
            const rec = paraNumero(brutoRec);
            const { diff, status } = classificar(saldo, rec);
            out.push({
                nome,
                codigo:
                    mapa.codigo != null
                        ? textoOuNulo(linha[mapa.codigo])
                        : null,
                endereco:
                    mapa.endereco != null
                        ? textoOuNulo(linha[mapa.endereco])
                        : null,
                setor:
                    mapa.setor != null && textoOuNulo(linha[mapa.setor])
                        ? limparSetor(linha[mapa.setor])
                        : setorAba,
                saldo,
                rec,
                diff,
                status,
            });
        }
        return out;
    }

    function lerAbas(abas) {
        const produtos = [];
        const ignoradas = [];
        for (const aba of abas) {
            const res = lerAba(aba);
            if (res && res.length) produtos.push(...res);
            else ignoradas.push(aba.nome);
        }
        return { produtos, ignoradas };
    }

    /* ---------------------------------------------------------
     4. Estado e indicadores
     --------------------------------------------------------- */
    const state = {
        arquivo: "",
        padrao: true,
        produtos: [],
        setores: [],
        page: "dashboard",
        busca: "",
        fSetor: "",
        fCodigo: "",
        fStatus: "",
        limite: 60,
        rSetor: "",
    };

    const STATUS = {
        falta: { label: "Em falta", ord: 0, cor: "var(--c-falta)" },
        abaixo: { label: "Abaixo", ord: 1, cor: "var(--c-abaixo)" },
        ideal: { label: "Ideal", ord: 2, cor: "var(--c-ideal)" },
        acima: { label: "Acima", ord: 3, cor: "var(--c-acima)" },
    };

    function stats(lista) {
        const s = {
            total: lista.length,
            estoque: 0,
            falta: 0,
            abaixo: 0,
            ideal: 0,
            acima: 0,
        };
        for (const p of lista) {
            if (p.saldo > 0) s.estoque++;
            s[p.status]++;
        }
        return s;
    }

    function setDados(arquivo, produtos, padrao) {
        state.arquivo = arquivo;
        state.padrao = padrao;
        state.produtos = produtos;
        state.setores = [...new Set(produtos.map((p) => p.setor))].sort(
            porNome,
        );
        state.fSetor = state.fCodigo = state.fStatus = state.busca = "";
        state.rSetor = "";
        state.limite = 60;
        $("#busca-global").value = "";
        $("#f-codigo").value = "";
        preencherSetores();
        renderArquivo();
        renderTudo();
        window.dispatchEvent(new CustomEvent("estoque:dados"));
    }

    function salvar() {
        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                    arquivo: state.arquivo,
                    produtos: state.produtos,
                }),
            );
        } catch {
            /* sem armazenamento: tudo bem */
        }
    }
    function limparSalvo() {
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch {
            /* ignora */
        }
    }
    function carregarSalvo() {
        try {
            const bruto = localStorage.getItem(STORAGE_KEY);
            if (!bruto) return null;
            const d = JSON.parse(bruto);
            if (d && Array.isArray(d.produtos) && d.produtos.length) return d;
        } catch {
            /* ignora */
        }
        return null;
    }

    /* ---------------------------------------------------------
     5. Pedaços de HTML
     --------------------------------------------------------- */
    const ICONES = {
        total: `<svg viewBox="0 0 48 48"><path d="M24 4 6 13v22l18 9 18-9V13z" fill="#c98a5e"/><path d="M24 4 6 13l18 9 18-9z" fill="#dda57a"/><path d="M24 22v22l18-9V13z" fill="#b57448"/><path d="M24 22 6 13v22l18 9z" fill="#c98a5e"/><path d="M24 22v10" stroke="#f7e4d4" stroke-width="1.6" stroke-linecap="round"/></svg>`,
        estoque: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#2fa75f"/><rect x="13" y="13" width="22" height="22" rx="5" fill="#fff"/><path d="m18.500 24.500 4 4 7.500-8.500" fill="none" stroke="#2fa75f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        abaixo: `<svg viewBox="0 0 48 48"><path d="M24 5c1.200 0 2.300.6 3 1.700l17 29.500c1.400 2.400-.3 5.300-3 5.300H7c-2.700 0-4.400-2.900-3-5.300L21 6.700C21.700 5.600 22.800 5 24 5z" fill="#f0892b"/><rect x="22" y="16" width="4" height="13" rx="2" fill="#fff"/><circle cx="24" cy="34" r="2.300" fill="#fff"/></svg>`,
        falta: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#e53238"/><rect x="22" y="11" width="4" height="17" rx="2" fill="#fff"/><circle cx="24" cy="34" r="2.600" fill="#fff"/></svg>`,
    };

    function cartao(tipo, label, valor, sub, extraClasse = "") {
        return `<article class="card card--${tipo} ${extraClasse}">
      <div class="card__icon">${ICONES[tipo]}</div>
      <div class="card__body">
        <div class="card__label">${label}</div>
        <div class="card__value">${valor}</div>
        <div class="card__sub">${sub}</div>
      </div>
    </article>`;
    }

    const cartoes4 = (s) =>
        [
            cartao("total", "Total de Produtos", fmt(s.total), "Cadastrados"),
            cartao(
                "estoque",
                "Itens em Estoque",
                fmt(s.estoque),
                `(${pct(s.estoque, s.total)})`,
            ),
            cartao(
                "abaixo",
                "Abaixo do Recomendável",
                fmt(s.abaixo),
                `(${pct(s.abaixo, s.total)})`,
            ),
            cartao(
                "falta",
                "Itens em Falta",
                fmt(s.falta),
                `(${pct(s.falta, s.total)})`,
            ),
        ].join("");

    const cartoes3 = (s) =>
        [
            cartao(
                "estoque",
                "Itens em Estoque",
                fmt(s.estoque),
                `(${pct(s.estoque, s.total)})`,
            ),
            cartao(
                "abaixo",
                "Abaixo do Recomendável",
                fmt(s.abaixo),
                `(${pct(s.abaixo, s.total)})`,
            ),
            cartao(
                "falta",
                "Itens em Falta",
                fmt(s.falta),
                `(${pct(s.falta, s.total)})`,
            ),
        ].join("");

    // Emoji de cada produto conforme o SETOR (nome da aba da planilha).
    // Basta o nome do setor CONTER uma das palavras (sem acento).
    // Para trocar ou incluir, edite esta lista: [palavras, emoji].
    const EMOJI_SETOR = [
        [["embal"], "📦"],
        [["horti", "fruta", "legume", "verdura"], "🥬"],
        [["lat", "embut", "defu", "frios", "queijo"], "🧀"],
        [["limp"], "🧽​"],
        [["mercearia"], "🛒​"],
        [["produc"], "🏭​"],
        [["proteina", "carne", "acougue"], "🥩"],
    ];
    const EMOJI_PADRAO = "-"; // setor que não está na lista (ex.: planilha importada nova)

    const emojiDe = (setor) => {
        const n = String(setor)
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();
        const achado = EMOJI_SETOR.find(([palavras]) =>
            palavras.some((w) => n.includes(w)),
        );
        return achado ? achado[1] : EMOJI_PADRAO;
    };

    const thumb = (p) =>
        `<div class="thumb" aria-hidden="true">${emojiDe(p.setor)}</div>`;
    const badge = (st) =>
        `<span class="badge badge--${st}">${STATUS[st].label}</span>`;

    const linhaAbaixo = (p) => `<div class="row">
    ${thumb(p)}
    <div class="row__main">
      <div class="row__name" title="${esc(p.nome)}">${esc(p.nome)}</div>
      <div class="row__meta">
        <span><b>Atual:</b> ${fmt(p.saldo)}</span>
        <span><b>Recomendável:</b> ${fmt(p.rec)}</span>
        <span><em>${esc(p.setor)}</em></span>
      </div>
    </div>
    ${badge(p.status)}
  </div>`;

    const linhaEndereco = (p) => `<div class="row row--addr">
    ${thumb(p)}
    <div class="row__cols">
      <div class="col"><b>Nome:</b><span title="${esc(p.nome)}">${esc(p.nome)}</span></div>
      <div class="col"><b>Endereço:</b><span title="${esc(p.endereco || "")}">${esc(p.endereco || "—")}</span></div>
      <div class="col"><b>Código:</b><span>${esc(p.codigo || "—")}</span></div>
    </div>
  </div>`;

    const linhaProduto = (p) => `<div class="row">
    ${thumb(p)}
    <div class="row__main">
      <div class="row__name" title="${esc(p.nome)}">${esc(p.nome)}</div>
      <div class="row__meta">
        <span><b>Atual:</b>${fmt(p.saldo)}</span>
        <span><b>Recomendável:</b>${fmt(p.rec)}</span>
        <span><b>Código:</b>${esc(p.codigo || "—")}</span>
        <span><em>${esc(p.setor)}${p.endereco ? " · " + esc(p.endereco) : ""}</em></span>
      </div>
    </div>
    ${badge(p.status)}
  </div>`;

    const vazio = (msg) => `<div class="empty">${msg}</div>`;

    /* ---------------------------------------------------------
     6. Gráficos em SVG
     --------------------------------------------------------- */
    const COR = {
        falta: "#d92d3a",
        abaixo: "#f0892b",
        ideal: "#c9b79c",
        acima: "#3a9a5b",
    };

    function donut(itens, total) {
        const R = 74,
            W = 34,
            C = 2 * Math.PI * R;
        let acc = 0;
        const arcos = itens
            .filter((i) => i.valor > 0)
            .map((i) => {
                const len = (i.valor / total) * C;
                const el = `<circle cx="105" cy="105" r="${R}" fill="none" stroke="${i.cor}" stroke-width="${W}"
        stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 105 105)">
        <title>${esc(i.label)}: ${fmt(i.valor)} (${pct(i.valor, total)})</title></circle>`;
                acc += len;
                return el;
            })
            .join("");
        return `<svg viewBox="0 0 210 210" role="img" aria-label="Situação geral do estoque">
      <circle cx="105" cy="105" r="${R}" fill="none" stroke="#eee9e2" stroke-width="${W}"/>
      ${arcos}
      <text x="105" y="104" text-anchor="middle" font-size="30" font-weight="800">${fmt(total)}</text>
      <text x="105" y="124" text-anchor="middle" font-size="12" font-weight="600" style="fill:#5b5148">produtos</text>
    </svg>`;
    }

    function barrasEmpilhadas(linhas) {
        const W = 560,
            labelW = 160,
            barX = labelW + 6,
            barW = W - barX - 4,
            rowH = 36,
            barH = 22;
        const H = linhas.length * rowH + 4;
        const corpo = linhas
            .map((l, i) => {
                const y = i * rowH + 6;
                let x = barX;
                const segs = ["falta", "abaixo", "ideal", "acima"]
                    .map((k) => {
                        const w = l.total ? (l[k] / l.total) * barW : 0;
                        if (w <= 0) return "";
                        const seg = `<rect class="bar-hit" x="${x}" y="${y}" width="${w}" height="${barH}" fill="${COR[k]}">
          <title>${esc(l.label)} — ${STATUS[k].label}: ${fmt(l[k])} (${pct(l[k], l.total)})</title></rect>`;
                        x += w;
                        return seg;
                    })
                    .join("");
                return `<text x="${labelW}" y="${y + 15}" text-anchor="end" font-size="12.5" font-weight="600">${esc(trunc(l.label, 22))}</text>
        <rect x="${barX}" y="${y}" width="${barW}" height="${barH}" fill="#f1ede7" rx="3"/>${segs}`;
            })
            .join("");
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Situação por setor">${corpo}</svg>`;
    }

    function barrasHorizontais(itens, cor, sufixo) {
        if (!itens.length) return vazio("Nada para mostrar aqui.");
        const W = 560,
            rowH = 42,
            max = Math.max(...itens.map((i) => i.valor)) || 1,
            barMax = W - 80;
        const H = itens.length * rowH;
        const corpo = itens
            .map((it, i) => {
                const y = i * rowH;
                const w = Math.max(3, (it.valor / max) * barMax);
                return `<g class="bar-hit"><title>${esc(it.nome)} — ${fmt(it.valor)}${sufixo}</title>
        <text x="0" y="${y + 13}" font-size="12" font-weight="600">${esc(trunc(it.nome, 56))}</text>
        <rect x="0" y="${y + 19}" width="${w}" height="14" rx="3" fill="${cor}"/>
        <text x="${w + 8}" y="${y + 31}" font-size="12" font-weight="700">${fmt(it.valor)}</text></g>`;
            })
            .join("");
        return `<svg viewBox="0 0 ${W} ${H}" role="img">${corpo}</svg>`;
    }

    const legenda = (itens, total) =>
        itens
            .map(
                (i) =>
                    `<li><i style="background:${i.cor}"></i>${esc(i.label)}<span>${fmt(i.valor)} · ${pct(i.valor, total)}</span></li>`,
            )
            .join("");

    /* ---------------------------------------------------------
     7. Renderização das telas
     --------------------------------------------------------- */
    const MESES = [
        "Janeiro",
        "Fevereiro",
        "Março",
        "Abril",
        "Maio",
        "Junho",
        "Julho",
        "Agosto",
        "Setembro",
        "Outubro",
        "Novembro",
        "Dezembro",
    ];
    const DIAS = [
        "Domingo",
        "Segunda-feira",
        "Terça-feira",
        "Quarta-feira",
        "Quinta-feira",
        "Sexta-feira",
        "Sábado",
    ];

    function renderData() {
        const d = new Date();
        const txt = `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
        $$("[data-date]").forEach((el) => {
            el.textContent = txt;
        });
    }

    function renderArquivo() {
        const setores = state.setores.length;
        $("#file-info").innerHTML =
            `Planilha:<br><strong>${esc(state.arquivo)}</strong><br>${fmt(state.produtos.length)} produtos · ${setores} ${setores === 1 ? "setor" : "setores"}`;
        $("#btn-restaurar").hidden = state.padrao;
    }

    function preencherSetores() {
        const opts = ['<option value="">Todos os setores</option>']
            .concat(
                state.setores.map(
                    (s) => `<option value="${esc(s)}">${esc(s)}</option>`,
                ),
            )
            .join("");
        $("#f-setor").innerHTML = opts;
        $("#r-setor").innerHTML = opts;
        $("#f-setor").value = state.fSetor;
        $("#r-setor").value = state.rSetor;
    }

    function renderDashboard() {
        const s = stats(state.produtos);
        $("#cards-dashboard").innerHTML = cartoes4(s);

        const abaixo = state.produtos
            .filter((p) => p.status === "abaixo")
            .sort((a, b) => a.diff - b.diff || porNome(a.nome, b.nome))
            .slice(0, 8);
        $("#lista-abaixo").innerHTML = abaixo.length
            ? abaixo.map(linhaAbaixo).join("")
            : vazio("Nenhum produto abaixo do recomendável. 🎉");

        const falta = state.produtos
            .filter((p) => p.status === "falta")
            .sort((a, b) => b.rec - a.rec || porNome(a.nome, b.nome))
            .slice(0, 8);
        $("#lista-endereco").innerHTML = falta.length
            ? falta.map(linhaEndereco).join("")
            : vazio("Nenhum item em falta. 🎉");
    }

    function filtrarBase() {
        const q = norm(state.busca);
        const cod = norm(state.fCodigo);
        return state.produtos.filter(
            (p) =>
                (!state.fSetor || p.setor === state.fSetor) &&
                (!cod || norm(p.codigo).includes(cod)) &&
                (!q || norm(p.nome).includes(q) || norm(p.codigo).includes(q)),
        );
    }

    function renderProdutos() {
        const base = filtrarBase();
        $("#cards-produtos").innerHTML = cartoes3(stats(base));

        const lista = base
            .filter((p) => !state.fStatus || p.status === state.fStatus)
            .sort(
                (a, b) =>
                    STATUS[a.status].ord - STATUS[b.status].ord ||
                    a.diff - b.diff ||
                    porNome(a.nome, b.nome),
            );

        const visiveis = lista.slice(0, state.limite);
        $("#lista-produtos").innerHTML = visiveis.length
            ? visiveis.map(linhaProduto).join("")
            : vazio("Nenhum produto encontrado com esses filtros.");
        $("#produtos-contagem").textContent =
            `— ${fmt(lista.length)} ${lista.length === 1 ? "item" : "itens"}`;

        const restam = lista.length - visiveis.length;
        const btn = $("#btn-mais");
        btn.hidden = restam <= 0;
        if (restam > 0)
            btn.textContent = `Mostrar mais (${fmt(restam)} restantes)`;

        $("#f-setor").value = state.fSetor;
        $("#f-status").value = state.fStatus;
    }

    function renderRelatorios() {
        const lista = state.rSetor
            ? state.produtos.filter((p) => p.setor === state.rSetor)
            : state.produtos;
        const s = stats(lista);
        $("#cards-relatorios").innerHTML = cartoes4(s);

        // situação geral
        const itens = ["falta", "abaixo", "ideal", "acima"].map((k) => ({
            label: STATUS[k].label,
            valor: s[k],
            cor: COR[k],
        }));
        $("#chart-donut").innerHTML = s.total
            ? donut(itens, s.total)
            : vazio("Sem dados.");
        $("#legend-donut").innerHTML = legenda(itens, s.total);

        // por setor (sempre todos)
        const porSetor = state.setores.map((nome) => {
            const ps = state.produtos.filter((p) => p.setor === nome);
            return { label: nome, ...stats(ps) };
        });
        $("#chart-setores").innerHTML = barrasEmpilhadas(porSetor);
        $("#legend-setores").innerHTML = itens
            .map(
                (i) =>
                    `<li><i style="background:${i.cor}"></i>${esc(i.label)}</li>`,
            )
            .join("");

        // top 10
        const faltas = lista
            .filter((p) => p.diff < 0)
            .sort((a, b) => a.diff - b.diff)
            .slice(0, 10)
            .map((p) => ({ nome: p.nome, valor: -p.diff }));
        const excessos = lista
            .filter((p) => p.diff > 0)
            .sort((a, b) => b.diff - a.diff)
            .slice(0, 10)
            .map((p) => ({ nome: p.nome, valor: p.diff }));
        $("#chart-faltas").innerHTML = barrasHorizontais(
            faltas,
            COR.falta,
            " a repor",
        );
        $("#chart-excessos").innerHTML = barrasHorizontais(
            excessos,
            COR.acima,
            " acima",
        );

        // tabela
        const pill = (a, t) => {
            const v = t ? (a / t) * 100 : 0;
            const cls = v < 30 ? "ok" : v < 60 ? "warn" : "bad";
            return `<span class="pill pill--${cls}">${nf2.format(v)}%</span>`;
        };
        const linha = (
            l,
        ) => `<tr><td>${esc(l.label)}</td><td>${fmt(l.total)}</td><td>${fmt(l.estoque)}</td>
      <td>${fmt(l.abaixo)}</td><td>${fmt(l.falta)}</td><td>${fmt(l.ideal)}</td><td>${fmt(l.acima)}</td>
      <td>${pill(l.abaixo + l.falta, l.total)}</td></tr>`;
        const tot = { label: "Total", ...stats(state.produtos) };
        $("#tabela-setores").innerHTML =
            `<thead><tr><th>Setor</th><th>Itens</th><th>Em estoque</th><th>Abaixo</th>
      <th>Em falta</th><th>Ideal</th><th>Acima</th><th>% crítico</th></tr></thead>
      <tbody>${porSetor.map(linha).join("")}</tbody>
      <tfoot><tr><td>Total</td><td>${fmt(tot.total)}</td><td>${fmt(tot.estoque)}</td><td>${fmt(tot.abaixo)}</td>
      <td>${fmt(tot.falta)}</td><td>${fmt(tot.ideal)}</td><td>${fmt(tot.acima)}</td>
      <td>${pill(tot.abaixo + tot.falta, tot.total)}</td></tr></tfoot>`;
    }

    function renderTudo() {
        renderDashboard();
        renderProdutos();
        renderRelatorios();
    }

    /* ---------------------------------------------------------
     8. Navegação
     --------------------------------------------------------- */
    const PAGINAS = ["dashboard", "produtos", "relatorios", "contagem", "pedidos"];

    function rota() {
        const alvo = location.hash.replace("#", "");
        state.page = PAGINAS.includes(alvo) ? alvo : "dashboard";
        PAGINAS.forEach((p) => {
            $("#page-" + p).hidden = p !== state.page;
        });
        $$(".nav__item").forEach((a) =>
            a.classList.toggle("is-active", a.dataset.page === state.page),
        );
        window.scrollTo({ top: 0 });
    }

    /* ---------------------------------------------------------
     9. Avisos
     --------------------------------------------------------- */
    let toastTimer;
    function aviso(msg, tipo = "") {
        const t = $("#toast");
        t.textContent = msg;
        t.className = "toast" + (tipo ? " toast--" + tipo : "");
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(
            () => {
                t.hidden = true;
            },
            tipo === "error" ? 7000 : 4500,
        );
    }

    /* ---------------------------------------------------------
     10. Importação
     --------------------------------------------------------- */
    async function importar(file) {
        try {
            const ext = (file.name.split(".").pop() || "").toLowerCase();
            let abas;
            if (ext === "xlsx" || ext === "xlsm")
                abas = await lerXlsx(await file.arrayBuffer());
            else if (ext === "csv")
                abas = [
                    {
                        nome: file.name.replace(/\.[^.]+$/, ""),
                        linhas: lerCsv(await lerTextoArquivo(file)),
                    },
                ];
            else if (ext === "xls")
                throw new Error(
                    'O formato antigo .xls não é suportado. Abra no Excel e use "Salvar como" .xlsx.',
                );
            else
                throw new Error(
                    "Formato não suportado. Envie um arquivo .xlsx ou .csv.",
                );

            const { produtos, ignoradas } = lerAbas(abas);
            if (!produtos.length) {
                throw new Error(
                    'Não encontrei as colunas "Produto" e "Saldo Atual" (ou equivalentes) nessa planilha.',
                );
            }
            setDados(file.name, produtos, false);
            salvar();
            location.hash = "#dashboard";
            rota();
            const nSetores = state.setores.length;
            let msg = `Planilha importada: ${fmt(produtos.length)} produtos em ${nSetores} ${nSetores === 1 ? "setor" : "setores"}.`;
            if (ignoradas.length)
                msg += ` Abas ignoradas: ${ignoradas.join(", ")}.`;
            aviso(msg, "ok");
        } catch (e) {
            aviso(e.message || "Não consegui ler esse arquivo.", "error");
        }
    }

    function restaurarPadrao() {
        const { produtos } = lerAbas(window.DADOS_PADRAO.abas);
        limparSalvo();
        setDados(window.DADOS_PADRAO.arquivo, produtos, true);
        aviso("Planilha original restaurada.", "ok");
    }

    /* ---------------------------------------------------------
     11. Eventos
     --------------------------------------------------------- */
    function ligarEventos() {
        window.addEventListener("hashchange", rota);

        $("#btn-importar").addEventListener("click", () =>
            $("#input-arquivo").click(),
        );
        $("#input-arquivo").addEventListener("change", (e) => {
            const f = e.target.files[0];
            if (f)
                importar(f).finally(() => {
                    e.target.value = "";
                });
        });
        $("#btn-restaurar").addEventListener("click", restaurarPadrao);

        // busca global (topo)
        $("#busca-global").addEventListener("input", (e) => {
            if (state.page === "contagem") {
                window.dispatchEvent(
                    new CustomEvent("estoque:busca", { detail: e.target.value }),
                );
                return;
            }
            state.busca = e.target.value;
            state.limite = 60;
            if (state.busca && state.page !== "produtos")
                location.hash = "#produtos";
            renderProdutos();
        });

        // filtros da tela de produtos
        $("#f-setor").addEventListener("change", (e) => {
            state.fSetor = e.target.value;
            state.limite = 60;
            renderProdutos();
        });
        $("#f-status").addEventListener("change", (e) => {
            state.fStatus = e.target.value;
            state.limite = 60;
            renderProdutos();
        });
        $("#f-codigo").addEventListener("input", (e) => {
            state.fCodigo = e.target.value;
            state.limite = 60;
            renderProdutos();
        });
        $("#btn-limpar").addEventListener("click", () => {
            state.fSetor = state.fStatus = state.fCodigo = state.busca = "";
            $("#f-codigo").value = "";
            $("#busca-global").value = "";
            state.limite = 60;
            renderProdutos();
        });
        $("#btn-mais").addEventListener("click", () => {
            state.limite += 100;
            renderProdutos();
        });

        // filtro dos relatórios
        $("#r-setor").addEventListener("change", (e) => {
            state.rSetor = e.target.value;
            renderRelatorios();
        });

        // atalhos "Ver todos"
        document.addEventListener("click", (e) => {
            const b = e.target.closest("[data-go]");
            if (!b) return;
            state.fStatus = b.dataset.status || "";
            state.fSetor = state.fCodigo = state.busca = "";
            $("#f-codigo").value = "";
            $("#busca-global").value = "";
            state.limite = 60;
            renderProdutos();
            location.hash = "#" + b.dataset.go;
        });
    }

    /* ---------------------------------------------------------
     11b. Ponte com a aba Contagem (js/contagem.js)
     --------------------------------------------------------- */
    window.Estoque = {
        get produtos() {
            return state.produtos;
        },
        get setores() {
            return state.setores;
        },
        get arquivo() {
            return state.arquivo;
        },
        emojiDe,
        aviso,
        lerXlsx,
        /** novosSaldos: função (produto) => novo saldo | null; rotulo: texto somado ao nome do arquivo */
        ajustarSaldos(novosSaldos, rotulo) {
            let n = 0;
            for (const p of state.produtos) {
                const v = novosSaldos(p);
                if (v == null || !Number.isFinite(v)) continue;
                p.saldo = round2(v);
                Object.assign(p, classificar(p.saldo, p.rec));
                n++;
            }
            if (n) {
                if (rotulo && !state.arquivo.includes(rotulo))
                    state.arquivo += " + " + rotulo;
                state.padrao = false;
                salvar();
                renderArquivo();
                renderTudo();
                window.dispatchEvent(new CustomEvent("estoque:dados"));
            }
            return n;
        },
        aplicarContagem(novosSaldos) {
            return window.Estoque.ajustarSaldos(novosSaldos, "contagem");
        },
    };

    /* ---------------------------------------------------------
     12. Início
     --------------------------------------------------------- */
    window.addEventListener("padaria:sync", (e) => {
        if (!(e.detail || []).includes(STORAGE_KEY)) return;
        const salvo = carregarSalvo();
        if (salvo) setDados(salvo.arquivo, salvo.produtos, false);
        else {
            const { produtos } = lerAbas(window.DADOS_PADRAO.abas);
            setDados(window.DADOS_PADRAO.arquivo, produtos, true);
        }
    });

    function iniciar() {
        renderData();
        ligarEventos();

        const salvo = carregarSalvo();
        if (salvo) {
            setDados(salvo.arquivo, salvo.produtos, false);
        } else {
            const { produtos } = lerAbas(window.DADOS_PADRAO.abas);
            setDados(window.DADOS_PADRAO.arquivo, produtos, true);
        }
        rota();
    }

    document.addEventListener("DOMContentLoaded", iniciar);
})();
