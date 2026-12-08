/* =========================================================
   Padaria – aba Pedidos (romaneio das lojas)
   1) importa o romaneio do PAD (.xlsx, uma aba por loja)
   2) separação no celular: completo / parcial / não tem (X)
   3) devolve o MESMO arquivo com a coluna "Registro" preenchida
   4) prepara a baixa no PAD por depósito (com simulação do botão)
   ========================================================= */
(() => {
    "use strict";

    const $ = (s) => document.querySelector(s);
    const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });
    const fmt = (n) => (n == null || n === "" ? "—" : nf.format(n));
    const esc = (s) =>
        String(s ?? "").replace(
            /[&<>"']/g,
            (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
        );
    const chave = (s) =>
        String(s ?? "")
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase()
            .replace(/\[\s*\d+\s*\]/g, "")
            .replace(/\(\s*[a-z]{1,6}\s*\)\s*$/, "")
            .replace(/[^a-z0-9]/g, "");
    const busca = (s) =>
        String(s ?? "")
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase();
    const num = (v) => {
        if (typeof v === "number") return Number.isFinite(v) ? v : null;
        let s = String(v ?? "").trim().replace(/\s/g, "");
        if (!s) return null;
        if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
    };
    const r3 = (n) => Math.round(n * 1000) / 1000;
    const aviso = (m, t) => window.Estoque?.aviso(m, t);

    /* ---------------------------------------------------------
     Estado (guardado neste navegador)
     --------------------------------------------------------- */
    const CHAVE = "padaria-pedidos-v1";
    const CHAVE_EX = "padaria-pedidos-exemplo-visto"; // não recarregar o exemplo depois de removido
    let rom = null; // { titulo, arquivo, exemplo, b64, lojas:[{nome, itens:[...]}], lancados:{} }
    const ui = { etapa: "sep", loja: 0, busca: "", filtro: "", busca2: "", filtro2: "" };
    try {
        rom = JSON.parse(localStorage.getItem(CHAVE) || "null");
    } catch {
        rom = null;
    }
    let salvarT;
    function salvar() {
        clearTimeout(salvarT);
        salvarT = setTimeout(() => {
            try {
                localStorage.setItem(CHAVE, JSON.stringify(rom));
            } catch {
                aviso("Não consegui guardar o romaneio neste aparelho.", "error");
            }
        }, 200);
    }

    const b64de = (buf) => {
        let s = "";
        const b = new Uint8Array(buf);
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
        return btoa(s);
    };
    const bufDe = (b64) => {
        const s = atob(b64);
        const b = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
        return b.buffer;
    };

    /* ---------------------------------------------------------
     Leitura do romaneio
     --------------------------------------------------------- */
    function lerRomaneio(abas) {
        let titulo = "";
        const lojas = [];
        for (const aba of abas) {
            const L = aba.linhas;
            let h = -1;
            for (let i = 0; i < Math.min(L.length, 15); i++) {
                const r = (L[i] || []).map((v) => busca(v).trim());
                if (r[0] === "produto" && r.includes("registro")) {
                    h = i;
                    break;
                }
            }
            if (h < 0) continue;
            if (!titulo && L[0] && L[0][0]) titulo = String(L[0][0]).trim();
            const cab = L[h].map((v) => busca(v).trim());
            const cReg = cab.indexOf("registro");
            const cCod = cab.findIndex((v) => v.startsWith("cod"));
            const cQtd = cReg > 0 ? cReg - 1 : 2;
            let setor = "",
                grupo = "";
            const itens = [];
            for (let i = h + 1; i < L.length; i++) {
                const r = L[i] || [];
                const a = r[0] == null ? "" : String(r[0]).trim();
                if (!a) continue;
                if (/^setor\s*:/i.test(a)) {
                    setor = a.replace(/^setor\s*:\s*/i, "");
                    continue;
                }
                if (/^grupo\b/i.test(a)) {
                    grupo = a.replace(/^grupo\s*/i, "");
                    continue;
                }
                if (/^total\b/i.test(a)) continue;
                const pedido = num(r[cQtd]);
                if (pedido == null) continue;
                let cod = cCod >= 0 && r[cCod] != null ? String(r[cCod]).replace(/^_+/, "").trim() : "";
                const m = a.match(/\[\s*(\d+)\s*\]/);
                if (!cod && m) cod = m[1];
                itens.push({
                    linha: i + 1, // linha no Excel
                    setor,
                    grupo: grupo || "Outros",
                    nome: a.replace(/\s*\[\s*\d+\s*\]\s*/g, " ").trim(),
                    bruto: a,
                    cod,
                    pedido,
                    reg: null, // null = completo (padrão) | número | "X"
                    sep: false,
                });
            }
            if (itens.length) lojas.push({ nome: aba.nome, aba: aba.nome, itens });
        }
        return { titulo, lojas };
    }

    async function carregarArquivo(buf, arquivo, exemplo) {
        const E = window.Estoque;
        if (!E || !E.lerXlsx) throw new Error("O leitor de planilhas não carregou.");
        const abas = await E.lerXlsx(buf);
        const { titulo, lojas } = lerRomaneio(abas);
        if (!lojas.length) throw new Error('Não achei as colunas "Produto" e "Registro" nesse arquivo.');
        rom = { titulo, arquivo, exemplo: !!exemplo, b64: b64de(buf), lojas, lancados: {}, somar: {} };
        ui.loja = 0;
        salvar();
        render();
    }

    /* ---------------------------------------------------------
     Ligação com o estoque (depósito, endereço, saldo)
     --------------------------------------------------------- */
    let idxNome = new Map(),
        idxCod = new Map();
    function indexar() {
        idxNome = new Map();
        idxCod = new Map();
        for (const p of window.Estoque?.produtos || []) {
            const k = chave(p.nome);
            if (k && !idxNome.has(k)) idxNome.set(k, p);
            if (p.codigo) idxCod.set(String(p.codigo).replace(/^0+/, ""), p);
        }
    }
    const doEstoque = (it) => idxNome.get(chave(it.bruto)) || (it.cod && idxCod.get(String(it.cod).replace(/^0+/, ""))) || null;

    /* ---------------------------------------------------------
     Situação de cada item
     --------------------------------------------------------- */
    const enviado = (it) => (it.reg === "X" ? 0 : it.reg == null ? it.pedido : it.reg);
    const sit = (it) =>
        it.reg === "X" ? "x" : it.reg == null || r3(it.reg) === r3(it.pedido) ? "ok" : "parcial";

    /* ---------------------------------------------------------
     Tela
     --------------------------------------------------------- */
    const ICON = {
        total: `<svg viewBox="0 0 48 48"><path d="M24 4 6 13v22l18 9 18-9V13z" fill="#c98a5e"/><path d="M24 4 6 13l18 9 18-9z" fill="#dda57a"/><path d="M24 22v22l18-9V13z" fill="#b57448"/></svg>`,
        ok: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#2fa75f"/><path d="m15 24.5 6 6 12-13" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        parcial: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#f0892b"/><path d="M24 6a18 18 0 0 1 0 36z" fill="#fff"/></svg>`,
        x: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#e53238"/><path d="m16 16 16 16m0-16L16 32" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>`,
        dep: `<svg viewBox="0 0 48 48"><rect x="4" y="10" width="40" height="30" rx="4" fill="#7a4a1c"/><rect x="9" y="16" width="30" height="6" rx="2" fill="#f2c58f"/><rect x="9" y="26" width="30" height="6" rx="2" fill="#f2c58f"/></svg>`,
    };
    const cartao = (tipo, cls, label, valor, sub) =>
        `<article class="card card--${cls}"><div class="card__icon">${ICON[tipo]}</div>
        <div class="card__body"><div class="card__label">${label}</div>
        <div class="card__value">${valor}</div><div class="card__sub">${sub}</div></div></article>`;

    function render() {
        if (!$("#page-pedidos")) return;
        indexar();
        $("#pd-tab-sep").setAttribute("aria-selected", ui.etapa === "sep");
        $("#pd-tab-pad").setAttribute("aria-selected", ui.etapa === "pad");
        $("#pd-sep").hidden = ui.etapa !== "sep";
        $("#pd-pad").hidden = ui.etapa !== "pad";
        $("#pd-baixar").disabled = !rom;
        $("#pd-remover").hidden = !rom;
        if (!rom) {
            $("#pd-titulo").textContent = "Nenhum romaneio carregado";
            $("#pd-arquivo").textContent = "Importe o romaneio do dia que sai do PAD.";
            $("#pd-tag").hidden = true;
            $("#pd-lojas").innerHTML = "";
            $("#pd-cards").innerHTML = "";
            $("#pd-lista").innerHTML = `<div class="empty">Toque em “Importar romaneio” e escolha o arquivo .xlsx do dia.</div>`;
            $("#pd-deps").innerHTML = "";
            $("#pd-cards-pad").innerHTML = "";
            $("#pd-somar").innerHTML = "";
            return;
        }
        $("#pd-titulo").textContent = rom.titulo || "Romaneio";
        $("#pd-arquivo").textContent = rom.arquivo;
        $("#pd-tag").hidden = !rom.exemplo;
        $("#pd-tag").textContent = "Exemplo";
        if (ui.etapa === "sep") renderSep();
        else renderPad();
    }

    function renderSep() {
        if (ui.loja >= rom.lojas.length) ui.loja = 0;
        $("#pd-lojas").innerHTML = rom.lojas
            .map((l, i) => {
                const feitos = l.itens.filter((x) => x.sep).length;
                return `<button type="button" data-loja="${i}" aria-pressed="${i === ui.loja}">${esc(l.nome)} <span>${feitos}/${l.itens.length}</span></button>`;
            })
            .join("");
        const loja = rom.lojas[ui.loja];
        const it = loja.itens;
        const c = { ok: 0, parcial: 0, x: 0 };
        let feitos = 0;
        for (const x of it) {
            c[sit(x)]++;
            if (x.sep) feitos++;
        }
        const p = (n) => (it.length ? Math.round((n / it.length) * 100) : 0) + "%";
        $("#pd-cards").innerHTML = [
            cartao("total", "total", "Separados", `${feitos}/${it.length}`, `(${p(feitos)})`),
            cartao("ok", "estoque", "Completos", fmt(c.ok), "foi tudo"),
            cartao("parcial", "abaixo", "Parciais", fmt(c.parcial), "foi uma parte"),
            cartao("x", "falta", "Não tem (X)", fmt(c.x), "não foi nada"),
        ].join("");
        $("#pd-barra").style.width = p(feitos);
        $("#pd-loja-tit").innerHTML = `Loja ${esc(loja.nome)} <small>— ${it.length} itens</small>`;

        const zeros = it.filter((x) => !x.sep && x.reg == null && doEstoque(x)?.saldo <= 0);
        const al = $("#pd-alerta");
        al.hidden = !zeros.length || ui.filtro === "zero";
        al.innerHTML = zeros.length
            ? `<b>${zeros.length} ${zeros.length === 1 ? "item está" : "itens estão"} com saldo zero no estoque.</b> Confira esses primeiro: talvez nem precise andar até lá. <button type="button" class="ct-link" data-a="ver-zeros">Ver esses itens</button>`
            : "";

        const q = busca(ui.busca).trim();
        const lista = it.filter((x) => {
            if (ui.filtro === "pend" && x.sep) return false;
            if (ui.filtro === "exc" && sit(x) === "ok") return false;
            if (ui.filtro === "zero" && !(doEstoque(x)?.saldo <= 0)) return false;
            return !q || busca(x.nome).includes(q) || String(x.cod).includes(q);
        });
        let grupo = null;
        $("#pd-lista").innerHTML = lista.length
            ? lista
                  .map((x) => {
                      const head = x.grupo !== grupo ? `<div class="pd-grupo">${esc(x.grupo)}</div>` : "";
                      grupo = x.grupo;
                      return head + linha(x);
                  })
                  .join("")
            : `<div class="empty">Nada para mostrar com esse filtro.</div>`;
    }

    function linha(x) {
        const s = sit(x);
        const e = doEstoque(x);
        const i = rom.lojas[ui.loja].itens.indexOf(x);
        const local = e ? `${esc(e.setor)}${e.endereco ? " · " + esc(e.endereco) : ""}` : "Depósito não identificado";
        const saldo = e ? `<span class="${e.saldo <= 0 ? "pd-zero" : ""}"><b>Estoque:</b>${fmt(e.saldo)}</span>` : "";
        return `<div class="row pd-row is-${s}${x.sep ? " is-sep" : ""}" data-i="${i}">
      <button type="button" class="pd-check" data-a="sep" aria-pressed="${x.sep}" aria-label="${x.sep ? "Desmarcar" : "Marcar"} ${esc(x.nome)} como separado">${x.sep ? "✓" : ""}</button>
      <div class="row__main">
        <div class="row__name" title="${esc(x.nome)}">${esc(x.nome)}</div>
        <div class="row__meta">
          <span><b>Código:</b>${esc(x.cod || "—")}</span>
          ${saldo}
          <span><em>${local}</em></span>
        </div>
      </div>
      <div class="pd-qtd"><small>Pedido</small><b>${fmt(x.pedido)}</b></div>
      <div class="pd-op" role="group" aria-label="O que foi enviado">
        <button type="button" data-a="ok" aria-pressed="${s === "ok"}">Completo</button>
        <button type="button" data-a="parcial" aria-pressed="${s === "parcial"}">${s === "parcial" ? "Foi " + fmt(x.reg) : "Parcial"}</button>
        <button type="button" data-a="x" aria-pressed="${s === "x"}">Não tem</button>
      </div>
      <form class="pd-parcial" data-f="${i}" hidden>
        <label>Quanto foi? <input inputmode="decimal" autocomplete="off" value="${s === "parcial" ? fmt(x.reg) : ""}" /></label>
        <button class="ct-btn ct-btn--pri">OK</button>
        <button type="button" class="ct-btn ct-btn--ghost" data-a="cancelar">Cancelar</button>
      </form>
    </div>`;
    }

    /* ---------- etapa 2: somas para o PAD ---------- */
    const somaLoja = (l) => !rom.somar || rom.somar[l.nome] !== false;
    function porDeposito() {
        const deps = new Map();
        for (const l of rom.lojas) {
            if (!somaLoja(l)) continue;
            for (const x of l.itens) {
                const q = enviado(x);
                if (!(q > 0)) continue;
                const e = doEstoque(x);
                const d = e ? e.setor : "Depósito não identificado";
                if (!deps.has(d)) deps.set(d, new Map());
                const m = deps.get(d);
                const k = e ? "e:" + chave(e.nome) : "r:" + chave(x.bruto);
                const o = m.get(k) || { k, nome: x.nome, cod: x.cod, total: 0, lojas: [] };
                if (!o.cod && x.cod) o.cod = x.cod;
                o.total = r3(o.total + q);
                o.lojas.push(`${l.nome}: ${fmt(q)}`);
                m.set(k, o);
            }
        }
        return [...deps.entries()]
            .map(([nome, m]) => ({ nome, itens: [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")) }))
            .sort(
                (a, b) =>
                    (a.nome.startsWith("Depósito não") ? 1 : 0) - (b.nome.startsWith("Depósito não") ? 1 : 0) ||
                    a.nome.localeCompare(b.nome, "pt-BR"),
            );
    }

    /* ---------- dar saída no estoque do site ---------- */
    const chaveProd = (p) => chave(p.setor) + "|" + chave(p.nome);
    function calcularSaida() {
        const porProd = new Map();
        const fora = [];
        for (const l of rom.lojas) {
            if (!somaLoja(l)) continue;
            for (const x of l.itens) {
                const q = enviado(x);
                if (!(q > 0)) continue;
                const p = doEstoque(x);
                if (!p) {
                    fora.push(`${x.nome} (${l.nome}: ${fmt(q)})`);
                    continue;
                }
                const o = porProd.get(p) || { q: 0 };
                o.q = r3(o.q + q);
                porProd.set(p, o);
            }
        }
        return { porProd, fora };
    }
    let saidaT = null;
    function renderSaida() {
        const el = $("#pd-saida");
        const sd = rom.saida;
        if (sd) {
            const quando = new Date(sd.quando).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
            el.className = "panel pd-saida is-feita";
            el.innerHTML = `<div class="pd-saida__txt"><h2>✓ Saída dada no estoque</h2>
              <p>${sd.itens.length} produto(s) descontados do Saldo Atual em ${esc(quando)}. Dashboard, Produtos e Relatórios já mostram os saldos novos.</p></div>
              <button type="button" class="ct-btn ct-btn--ghost" id="pd-saida-desfazer">Desfazer saída</button>`;
            return;
        }
        const { porProd, fora } = calcularSaida();
        el.className = "panel pd-saida";
        el.innerHTML = `<div class="pd-saida__txt"><h2>Dar saída no estoque</h2>
            <p>Desconta do Saldo Atual o que foi enviado para as lojas marcadas acima: <b>${porProd.size} produto(s)</b>.${fora.length ? ` ${fora.length} item(ns) não ligados à planilha ficam de fora.` : ""} Faça isso depois de terminar a separação.</p>
            ${fora.length ? `<details><summary>Ver os que ficam de fora</summary><ul>${fora.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}</div>
            <button type="button" class="ct-btn ct-btn--pri" id="pd-saida-dar"${porProd.size ? "" : " disabled"}>Dar saída no estoque</button>`;
    }
    $("#pd-saida").addEventListener("click", (e) => {
        if (e.target.closest("#pd-saida-dar")) {
            const b = e.target.closest("#pd-saida-dar");
            if (!saidaT) {
                b.textContent = "Toque de novo para confirmar";
                saidaT = setTimeout(() => {
                    saidaT = null;
                    if (b.isConnected) b.textContent = "Dar saída no estoque";
                }, 4000);
                return;
            }
            clearTimeout(saidaT);
            saidaT = null;
            const { porProd } = calcularSaida();
            const itens = [...porProd.entries()].map(([p, o]) => [chaveProd(p), o.q]);
            const mapa = new Map(itens);
            const n = window.Estoque.ajustarSaldos((p) => (mapa.has(chaveProd(p)) ? p.saldo - mapa.get(chaveProd(p)) : null), "saídas");
            rom.saida = { quando: Date.now(), itens };
            salvar();
            renderPad();
            aviso(`Saída dada: ${n} produto(s) descontados do estoque.`, "ok");
        } else if (e.target.closest("#pd-saida-desfazer")) {
            const mapa = new Map(rom.saida.itens);
            const n = window.Estoque.ajustarSaldos((p) => (mapa.has(chaveProd(p)) ? p.saldo + mapa.get(chaveProd(p)) : null));
            rom.saida = null;
            salvar();
            renderPad();
            aviso(`Saída desfeita: ${n} produto(s) voltaram ao saldo anterior.`, "ok");
        }
    });

    let depsAtuais = [];
    function renderPad() {
        rom.lancados = rom.lancados || {};
        $("#pd-somar").innerHTML = rom.lojas
            .map((l, i) => `<button type="button" data-somar="${i}" aria-pressed="${somaLoja(l)}">${somaLoja(l) ? "✓ " : ""}${esc(l.nome)}</button>`)
            .join("");
        const deps = porDeposito();
        const todos = deps.flatMap((d) => d.itens);
        const feitos = todos.filter((o) => rom.lancados[o.k]).length;
        const xs = rom.lojas.filter(somaLoja).reduce((s, l) => s + l.itens.filter((x) => sit(x) === "x").length, 0);
        $("#pd-cards-pad").innerHTML = [
            cartao("dep", "total", "Produtos para lançar", fmt(todos.length), `em ${deps.length} depósito(s)`),
            cartao("ok", "estoque", "Já lançados", `${feitos}/${todos.length}`, todos.length ? `(${Math.round((feitos / todos.length) * 100)}%)` : ""),
            cartao("x", "falta", "Fora da soma (X)", fmt(xs), "não foram enviados"),
        ].join("");
        renderSaida();
        const q = busca(ui.busca2 || "").trim();
        depsAtuais = deps;
        const html = deps
            .map((d, di) => {
                const its = d.itens.filter(
                    (o) =>
                        (ui.filtro2 !== "pend" || !rom.lancados[o.k]) &&
                        (!q || busca(o.nome).includes(q) || String(o.cod).includes(q)),
                );
                if (!its.length) return "";
                const ok = d.itens.filter((o) => rom.lancados[o.k]).length;
                const completo = ok === d.itens.length;
                return `<section class="panel pd-dep${completo ? " is-feito" : ""}">
          <div class="panel__head">
            <h2>${completo ? "✓ " : ""}${esc(d.nome)} <small>— ${ok}/${d.itens.length} lançados</small></h2>
            <button type="button" class="ct-btn ${completo ? "ct-btn--ghost" : "ct-btn--pri"} pd-dep-btn" data-dep="${di}">${completo ? "Desmarcar todos" : "Marcar todos como lançados"}</button>
          </div>
          ${d.nome.startsWith("Depósito não") ? `<p class="pd-obs">Produtos que não achei na sua planilha de estoque. Procure pelo nome no PAD.</p>` : ""}
          <div class="pd-baixa">${its
              .map(
                  (o) => `<div class="pd-baixa__l${rom.lancados[o.k] ? " is-ok" : ""}" data-k="${esc(o.k)}">
                <button type="button" class="pd-check" data-a="lanc" aria-pressed="${!!rom.lancados[o.k]}" aria-label="Marcar ${esc(o.nome)} como lançado">${rom.lancados[o.k] ? "✓" : ""}</button>
                <span class="pd-baixa__n">${esc(o.nome)}${o.cod ? ` <i>Cód. ${esc(o.cod)}</i>` : ""}<span class="pd-baixa__lojas">${esc(o.lojas.join(" · "))}</span></span>
                <b>${fmt(o.total)}</b></div>`,
              )
              .join("")}</div>
        </section>`;
            })
            .join("");
        $("#pd-deps").innerHTML = html || `<div class="empty">Nada para mostrar com esse filtro.</div>`;
    }

    /* ---------------------------------------------------------
     Eventos
     --------------------------------------------------------- */
    $("#pd-importar").addEventListener("click", () => $("#pd-arq").click());
    $("#pd-arq").addEventListener("change", async (e) => {
        const f = e.target.files[0];
        e.target.value = "";
        if (!f) return;
        if (rom && !rom.exemplo && rom.lojas.some((l) => l.itens.some((x) => x.sep || x.reg != null)) && !confirmarTroca()) return;
        try {
            await carregarArquivo(await f.arrayBuffer(), f.name, false);
            aviso(`Romaneio carregado: ${rom.lojas.length} loja(s).`, "ok");
        } catch (err) {
            aviso(err.message || "Não consegui ler esse arquivo.", "error");
        }
    });
    // Sem janela de confirmação do navegador: usa a do Contagem se existir.
    function confirmarTroca() {
        aviso("Baixe o romaneio preenchido antes de importar outro. Importe de novo para confirmar.", "error");
        const agora = Date.now();
        if (confirmarTroca.ultima && agora - confirmarTroca.ultima < 15000) return true;
        confirmarTroca.ultima = agora;
        return false;
    }

    let removerT = null;
    $("#pd-remover").addEventListener("click", () => {
        if (!rom) return;
        const b = $("#pd-remover");
        if (!removerT) {
            b.textContent = "Toque de novo para remover";
            b.classList.add("is-confirmar");
            removerT = setTimeout(() => {
                removerT = null;
                b.textContent = "Remover romaneio";
                b.classList.remove("is-confirmar");
            }, 4000);
            return;
        }
        clearTimeout(removerT);
        removerT = null;
        b.textContent = "Remover romaneio";
        b.classList.remove("is-confirmar");
        const tinhaSaida = !!rom.saida;
        rom = null;
        ui.loja = 0;
        if (tinhaSaida) setTimeout(() => aviso("Romaneio removido. A saída que já foi dada continua descontada no estoque.", "ok"), 50);
        try {
            localStorage.removeItem(CHAVE);
            localStorage.setItem(CHAVE_EX, "1");
        } catch {
            /* ignora */
        }
        render();
        aviso("Romaneio removido.", "ok");
    });

    $("#pd-tab-sep").addEventListener("click", () => {
        ui.etapa = "sep";
        render();
    });
    $("#pd-tab-pad").addEventListener("click", () => {
        ui.etapa = "pad";
        render();
    });
    $("#pd-lojas").addEventListener("click", (e) => {
        const b = e.target.closest("[data-loja]");
        if (!b) return;
        ui.loja = +b.dataset.loja;
        render();
    });
    $("#pd-busca").addEventListener("input", (e) => {
        ui.busca = e.target.value;
        renderSep();
    });
    $("#pd-filtro").addEventListener("change", (e) => {
        ui.filtro = e.target.value;
        renderSep();
    });
    $("#pd-alerta").addEventListener("click", (e) => {
        if (e.target.closest('[data-a="ver-zeros"]')) {
            ui.filtro = "zero";
            $("#pd-filtro").value = "zero";
            renderSep();
        }
    });
    $("#pd-tudo").addEventListener("click", () => {
        const loja = rom && rom.lojas[ui.loja];
        if (!loja) return;
        const q = busca(ui.busca).trim();
        let n = 0;
        for (const x of loja.itens) {
            if (ui.filtro === "exc" && sit(x) === "ok") continue;
            if (ui.filtro === "zero" && !(doEstoque(x)?.saldo <= 0)) continue;
            if (q && !(busca(x.nome).includes(q) || String(x.cod).includes(q))) continue;
            if (!x.sep) {
                x.sep = true;
                n++;
            }
        }
        salvar();
        renderSep();
        aviso(`${n} item(ns) marcados como separados.`, "ok");
    });

    $("#pd-lista").addEventListener("click", (e) => {
        const row = e.target.closest(".pd-row");
        const b = e.target.closest("[data-a]");
        if (!row || !b) return;
        const x = rom.lojas[ui.loja].itens[+row.dataset.i];
        const a = b.dataset.a;
        if (a === "sep") x.sep = !x.sep;
        else if (a === "ok") {
            x.reg = null;
            x.sep = true;
        } else if (a === "x") {
            x.reg = "X";
            x.sep = true;
        } else if (a === "parcial") {
            const f = row.querySelector(".pd-parcial");
            f.hidden = false;
            const inp = f.querySelector("input");
            inp.focus();
            inp.select();
            return;
        } else if (a === "cancelar") {
            row.querySelector(".pd-parcial").hidden = true;
            return;
        } else return;
        salvar();
        renderSep();
    });
    $("#pd-lista").addEventListener("submit", (e) => {
        e.preventDefault();
        const f = e.target.closest(".pd-parcial");
        if (!f) return;
        const x = rom.lojas[ui.loja].itens[+f.dataset.f];
        const v = num(f.querySelector("input").value);
        if (v == null) return;
        x.reg = v <= 0 ? "X" : r3(v);
        x.sep = true;
        salvar();
        renderSep();
    });

    $("#pd-deps").addEventListener("click", (e) => {
        const md = e.target.closest("[data-dep]");
        if (md) {
            const d = depsAtuais[+md.dataset.dep];
            if (!d) return;
            const todos = d.itens.every((o) => rom.lancados[o.k]);
            for (const o of d.itens) {
                if (todos) delete rom.lancados[o.k];
                else rom.lancados[o.k] = true;
            }
            salvar();
            renderPad();
            aviso(todos ? `${d.nome}: itens desmarcados.` : `${d.nome}: ${d.itens.length} produto(s) marcados como lançados.`, todos ? "" : "ok");
            return;
        }
        const b = e.target.closest('[data-a="lanc"]');
        const l = e.target.closest(".pd-baixa__l");
        if (!b || !l) return;
        const k = l.dataset.k;
        if (rom.lancados[k]) delete rom.lancados[k];
        else rom.lancados[k] = true;
        salvar();
        renderPad();
    });
    $("#pd-somar").addEventListener("click", (e) => {
        const b = e.target.closest("[data-somar]");
        if (!b) return;
        const l = rom.lojas[+b.dataset.somar];
        if (rom.saida) {
            aviso("A saída já foi dada com essas lojas. Desfaça a saída para mudar a seleção.", "error");
            return;
        }
        rom.somar = rom.somar || {};
        rom.somar[l.nome] = !somaLoja(l);
        salvar();
        renderPad();
    });
    $("#pd-busca2").addEventListener("input", (e) => {
        ui.busca2 = e.target.value;
        renderPad();
    });
    $("#pd-filtro2").addEventListener("change", (e) => {
        ui.filtro2 = e.target.value;
        renderPad();
    });
    $("#pd-zerar-lanc").addEventListener("click", () => {
        if (!rom) return;
        rom.lancados = {};
        salvar();
        renderPad();
    });

    /* ---------------------------------------------------------
     Baixar o mesmo romaneio com "Registro" preenchido
     --------------------------------------------------------- */
    const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    function colIdx(ref) {
        const l = (ref.match(/^[A-Z]+/i) || ["A"])[0].toUpperCase();
        let n = 0;
        for (const ch of l) n = n * 26 + ch.charCodeAt(0) - 64;
        return n;
    }
    function colLetra(n) {
        let s = "";
        for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
        return s;
    }
    async function gerarPreenchido() {
        const zip = await JSZip.loadAsync(bufDe(rom.b64));
        const P = new DOMParser();
        const wb = P.parseFromString(await zip.file("xl/workbook.xml").async("string"), "application/xml");
        const rels = P.parseFromString(await zip.file("xl/_rels/workbook.xml.rels").async("string"), "application/xml");
        const alvo = {};
        for (const r of rels.getElementsByTagName("Relationship")) alvo[r.getAttribute("Id")] = r.getAttribute("Target");
        for (const sh of wb.getElementsByTagName("sheet")) {
            const loja = rom.lojas.find((l) => l.aba === sh.getAttribute("name"));
            if (!loja) continue;
            const rid = sh.getAttributeNS(NS_REL, "id") || sh.getAttribute("r:id");
            let t = alvo[rid];
            if (!t) continue;
            t = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
            const doc = P.parseFromString(await zip.file(t).async("string"), "application/xml");
            const ns = doc.documentElement.namespaceURI;
            // coluna "Registro" = a do cabeçalho
            let colReg = 4;
            const linhas = new Map();
            for (const row of doc.getElementsByTagName("row")) linhas.set(+row.getAttribute("r"), row);
            const val = (c) => c.getElementsByTagName("v")[0]?.textContent ?? c.textContent;
            outer: for (const [, row] of linhas) {
                for (const c of row.getElementsByTagName("c")) {
                    const v = val(c);
                    if (c.getAttribute("t") === "s") {
                        const ss = await lerShared(zip);
                        if (busca(ss[+v]).trim() === "registro") {
                            colReg = colIdx(c.getAttribute("r"));
                            break outer;
                        }
                    } else if (busca(v).trim() === "registro") {
                        colReg = colIdx(c.getAttribute("r"));
                        break outer;
                    }
                }
            }
            for (const x of loja.itens) {
                const row = linhas.get(x.linha);
                if (!row) continue;
                const ref = colLetra(colReg) + x.linha;
                let cel = [...row.getElementsByTagName("c")].find((c) => c.getAttribute("r") === ref);
                if (!cel) {
                    cel = doc.createElementNS(ns, "c");
                    cel.setAttribute("r", ref);
                    const depois = [...row.getElementsByTagName("c")].find((c) => colIdx(c.getAttribute("r")) > colReg);
                    row.insertBefore(cel, depois || null);
                }
                while (cel.firstChild) cel.removeChild(cel.firstChild);
                const q = x.reg == null ? x.pedido : x.reg;
                if (q === "X") {
                    cel.setAttribute("t", "inlineStr");
                    const is = doc.createElementNS(ns, "is");
                    const tt = doc.createElementNS(ns, "t");
                    tt.textContent = "X";
                    is.appendChild(tt);
                    cel.appendChild(is);
                } else {
                    cel.removeAttribute("t");
                    const v = doc.createElementNS(ns, "v");
                    v.textContent = String(q);
                    cel.appendChild(v);
                }
            }
            zip.file(t, new XMLSerializer().serializeToString(doc));
        }
        zip.remove("xl/calcChain.xml");
        return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    }
    let sharedCache = null;
    async function lerShared(zip) {
        if (sharedCache) return sharedCache;
        const f = zip.file("xl/sharedStrings.xml");
        const out = [];
        if (f) {
            const d = new DOMParser().parseFromString(await f.async("string"), "application/xml");
            for (const si of d.getElementsByTagName("si")) out.push([...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
        }
        return (sharedCache = out);
    }
    async function baixar(nome, blob) {
        if (window.claude && typeof window.claude.use === "function") {
            const dl = await window.claude.use("downloads").catch(() => null);
            if (dl) {
                try {
                    await dl.save({ filename: nome, data: blob });
                    return true;
                } catch (e) {
                    if (e && e.code === "declined") return false;
                    throw e;
                }
            }
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = nome;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return true;
    }
    $("#pd-baixar").addEventListener("click", async () => {
        if (!rom) return;
        const pend = rom.lojas.reduce((s, l) => s + l.itens.filter((x) => !x.sep).length, 0);
        const btn = $("#pd-baixar");
        btn.disabled = true;
        try {
            sharedCache = null;
            const blob = await gerarPreenchido();
            const base = String(rom.arquivo || "romaneio.xlsx").replace(/\.xlsx?m?$/i, "");
            if (await baixar(base + " - preenchido.xlsx", blob))
                aviso(pend ? `Romaneio gerado. ${pend} item(ns) ainda não marcados foram gravados como completos.` : "Romaneio preenchido gerado.", pend ? "" : "ok");
        } catch {
            aviso("Não consegui gerar o arquivo.", "error");
        } finally {
            btn.disabled = false;
        }
    });

    /* ---------------------------------------------------------
     Início
     --------------------------------------------------------- */
    window.addEventListener("estoque:dados", render);
    window.addEventListener("padaria:sync", (e) => {
        if (!(e.detail || []).includes(CHAVE)) return;
        try {
            rom = JSON.parse(localStorage.getItem(CHAVE) || "null");
        } catch {
            rom = null;
        }
        if (rom && ui.loja >= rom.lojas.length) ui.loja = 0;
        render();
    });
    window.addEventListener("hashchange", () => {
        if (location.hash === "#pedidos") render();
    });
    async function iniciar() {
        let visto = false;
        try {
            visto = !!localStorage.getItem(CHAVE_EX);
        } catch {
            /* ignora */
        }
        if (!rom && !visto) {
            try {
                // exemplo guardado em base64 (texto) para funcionar em qualquer hospedagem
                const r = await fetch("exemplos/romaneio-13-11.txt");
                if (r.ok) await carregarArquivo(bufDe((await r.text()).trim()), "Romaneio_13.11.xlsx", true);
                localStorage.setItem(CHAVE_EX, "1");
            } catch {
                /* sem exemplo: tudo bem */
            }
        }
        render();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(iniciar, 0));
    else setTimeout(iniciar, 0);
})();
