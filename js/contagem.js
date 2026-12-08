/* =========================================================
   Padaria – aba Contagem
   Usa os produtos da planilha carregada (window.Estoque, em app.js).
   A contagem fica guardada neste navegador e sobrevive a uma nova
   importação: o produto é reconhecido pelo setor + nome.
   ========================================================= */
(() => {
    "use strict";

    const $ = (s) => document.querySelector(s);
    const nf = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });
    const fmt = (n) => (n == null || n === "" ? "—" : nf.format(n));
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
    const norm = (s) =>
        String(s ?? "")
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim();
    const num = (v) => {
        if (typeof v === "number") return Number.isFinite(v) ? v : null;
        let s = String(v ?? "")
            .trim()
            .replace(/\s/g, "");
        if (!s) return null;
        if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
    };
    const hoje = () => new Date().toLocaleDateString("pt-BR");
    const r3 = (n) => Math.round(n * 1000) / 1000;

    const UN_NOME = {
        UN: "unidades",
        UND: "unidades",
        PCT: "pacotes",
        CX: "caixas",
        FD: "fardos",
        RL: "rolos",
        GL: "galões",
        LT: "latas",
        SC: "sacos",
        PC: "peças",
        PÇ: "peças",
        MÇ: "maços",
        BARRA: "barras",
        KG: "quilos",
    };
    const unNome = (u) =>
        UN_NOME[u] || (u ? `itens (embalagem “${u}”)` : "unidades");

    /** "Arroz Camil (KG)" -> { nome: "Arroz Camil", un: "KG" } */
    function separarUnidade(nomeBruto) {
        const s = String(nomeBruto || "").trim();
        const m = s.match(/\(\s*([A-Za-zÇç]{1,6})\s*\)\s*$/);
        if (!m) return { nome: s, un: "" };
        let un = m[1].toUpperCase();
        if (un === "UND") un = "UN";
        return { nome: s.slice(0, m.index).trim(), un };
    }

    /* ---------------------------------------------------------
     Guardado no navegador
     --------------------------------------------------------- */
    const CHAVE = "padaria-contagem-v1";
    let dados = {
        nome: "Contagem " + hoje(),
        cont: {}, // chave -> { v, t }
        emb: {}, // chave -> unidades por embalagem
        extras: [], // produtos cadastrados aqui
    };
    try {
        const s = JSON.parse(localStorage.getItem(CHAVE) || "null");
        if (s && typeof s === "object") dados = { ...dados, ...s };
    } catch {
        /* sem armazenamento */
    }
    let salvarT;
    function salvar() {
        clearTimeout(salvarT);
        salvarT = setTimeout(() => {
            try {
                localStorage.setItem(CHAVE, JSON.stringify(dados));
            } catch {
                /* ignora */
            }
        }, 200);
    }

    /* ---------------------------------------------------------
     Lista de itens = produtos da planilha + extras
     --------------------------------------------------------- */
    const chaveDe = (setor, nomeBruto) => norm(setor) + "|" + norm(nomeBruto);
    let itens = [];
    function montar() {
        const E = window.Estoque;
        const lista = (E ? E.produtos : []).map((p) => {
            const { nome, un } = separarUnidade(p.nome);
            return {
                k: chaveDe(p.setor, p.nome),
                nome,
                un,
                setor: p.setor,
                codigo: p.codigo,
                endereco: p.endereco,
                saldo: p.saldo,
                rec: p.rec,
                extra: false,
            };
        });
        const vistos = new Set(lista.map((i) => i.k));
        for (const x of dados.extras) {
            if (vistos.has(x.k)) continue;
            lista.push({ ...x, extra: true });
        }
        for (const it of lista) {
            const c = dados.cont[it.k];
            it.cont = c ? c.v : null;
            it.t = c ? c.t : 0;
            it.emb = dados.emb[it.k] ?? null;
        }
        itens = lista;
    }
    const situacao = (it) =>
        it.cont == null
            ? "pend"
            : it.saldo == null
              ? "dn"
              : r3(it.cont) === r3(it.saldo)
                ? "ok"
                : "dv";
    const setores = () => [...new Set(itens.map((i) => i.setor))];

    /* ---------------------------------------------------------
     Desenho da tela
     --------------------------------------------------------- */
    const f = { setor: "", busca: "", sit: "", limite: 60 };
    const ICON = {
        total: `<svg viewBox="0 0 48 48"><path d="M24 4 6 13v22l18 9 18-9V13z" fill="#c98a5e"/><path d="M24 4 6 13l18 9 18-9z" fill="#dda57a"/><path d="M24 22v22l18-9V13z" fill="#b57448"/></svg>`,
        ok: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#2fa75f"/><path d="m15 24.5 6 6 12-13" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        pend: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#f0892b"/><path d="M24 12v13l8 5" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>`,
        dv: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#e53238"/><rect x="22" y="11" width="4" height="17" rx="2" fill="#fff"/><circle cx="24" cy="34" r="2.6" fill="#fff"/></svg>`,
    };
    const cartao = (tipo, cls, label, valor, sub) =>
        `<article class="card card--${cls}"><div class="card__icon">${ICON[tipo]}</div>
        <div class="card__body"><div class="card__label">${label}</div>
        <div class="card__value">${valor}</div><div class="card__sub">${sub}</div></div></article>`;

    function filtrados() {
        const q = norm(f.busca);
        return itens.filter((it) => {
            if (!q && f.setor && it.setor !== f.setor) return false;
            const s = situacao(it);
            if (f.sit === "pend" && s !== "pend") return false;
            if (f.sit === "dv" && s !== "dv") return false;
            if (f.sit === "feito" && s === "pend") return false;
            return (
                !q ||
                norm(it.nome).includes(q) ||
                norm(it.codigo).includes(q) ||
                norm(it.endereco).includes(q)
            );
        });
    }

    function linha(it) {
        const s = situacao(it);
        const d = it.cont != null && it.saldo != null ? r3(it.cont - it.saldo) : null;
        const emoji = window.Estoque ? window.Estoque.emojiDe(it.setor) : "";
        const res =
            s === "pend"
                ? "Não contado"
                : d == null
                  ? "Contado"
                  : d === 0
                    ? "Confere"
                    : (d > 0 ? "Sobra +" : "Falta ") + fmt(d);
        const dentro =
            it.emb && it.cont != null
                ? `<span>= ${fmt(it.cont * it.emb)} un. dentro</span>`
                : "";
        return `<div class="row ct-row is-${s}" data-k="${esc(it.k)}">
      <div class="thumb" aria-hidden="true">${emoji}</div>
      <div class="row__main">
        <div class="row__name" data-a="pad" title="${esc(it.nome)}">${esc(it.nome)}</div>
        <div class="row__meta">
          <span><b>Atual:</b>${fmt(it.saldo)} ${esc(it.un)}</span>
          <span><b>Código:</b>${esc(it.codigo || "—")}</span>
          <span><em>${esc(it.setor)}${it.endereco ? " · " + esc(it.endereco) : ""}${it.extra ? " · cadastrado na contagem" : ""}</em></span>
        </div>
        <div class="ct-res">${res}${dentro}</div>
      </div>
      <div class="ct-ctl">
        <button type="button" data-a="menos" aria-label="Menos 1">−</button>
        <button type="button" class="ct-n${it.cont == null ? " is-vazio" : ""}" data-a="pad" aria-label="Digitar quantidade">${it.cont == null ? "contar" : fmt(it.cont)}${it.cont != null && it.un ? `<small>${esc(it.un)}</small>` : ""}</button>
        <button type="button" data-a="mais" aria-label="Mais 1">+</button>
      </div>
    </div>`;
    }

    function render() {
        if (!$("#page-contagem")) return;
        // cartões (setor escolhido ou todos)
        const escopo = f.setor ? itens.filter((i) => i.setor === f.setor) : itens;
        let feitos = 0,
            dv = 0;
        for (const it of escopo) {
            const s = situacao(it);
            if (s !== "pend") feitos++;
            if (s === "dv") dv++;
        }
        const tot = escopo.length;
        const p = (n) => (tot ? Math.round((n / tot) * 100) : 0) + "%";
        $("#ct-cards").innerHTML = [
            cartao("total", "total", f.setor ? "Produtos no setor" : "Produtos", fmt(tot), f.setor || "Todos os setores"),
            cartao("ok", "estoque", "Já contados", fmt(feitos), `(${p(feitos)})`),
            cartao("pend", "abaixo", "Faltam contar", fmt(tot - feitos), `(${p(tot - feitos)})`),
            cartao("dv", "falta", "Com diferença", fmt(dv), "contado ≠ planilha"),
        ].join("");
        $("#ct-barra").style.width = p(feitos);

        // setores com progresso
        const por = {};
        for (const it of itens) {
            const o = (por[it.setor] = por[it.setor] || [0, 0]);
            o[1]++;
            if (it.cont != null) o[0]++;
        }
        $("#ct-setor").innerHTML =
            `<option value="">Todos os setores</option>` +
            setores()
                .map(
                    (s) =>
                        `<option value="${esc(s)}">${esc(s)} · ${por[s][0]}/${por[s][1]}</option>`,
                )
                .join("");
        $("#ct-setor").value = f.setor;
        $("#ct-situacao").value = f.sit;
        $("#ct-dl-setor").innerHTML = setores()
            .map((s) => `<option value="${esc(s)}">`)
            .join("");

        // lista: por setor, depois por endereço e nome (ordem de andar no depósito)
        const ordS = setores();
        const lista = filtrados().sort(
            (a, b) =>
                ordS.indexOf(a.setor) - ordS.indexOf(b.setor) ||
                String(a.endereco || "~").localeCompare(String(b.endereco || "~"), "pt-BR", { numeric: true }) ||
                a.nome.localeCompare(b.nome, "pt-BR"),
        );
        const vis = lista.slice(0, f.limite);
        $("#ct-lista").innerHTML = vis.length
            ? vis.map(linha).join("")
            : `<div class="empty">Nenhum produto com esses filtros.${f.busca ? ` <button type="button" class="ct-link" data-a="novo-busca">Cadastrar “${esc(f.busca)}”</button>` : ""}</div>`;
        $("#ct-qtd").textContent = `— ${fmt(lista.length)} ${lista.length === 1 ? "item" : "itens"}`;
        const restam = lista.length - vis.length;
        $("#ct-mais").hidden = restam <= 0;
        if (restam > 0) $("#ct-mais").textContent = `Mostrar mais (${fmt(restam)} restantes)`;
    }

    /* ---------------------------------------------------------
     Contar
     --------------------------------------------------------- */
    let desfazer = null;
    function definir(it, v) {
        desfazer = { k: it.k, antes: dados.cont[it.k] || null };
        if (v == null) delete dados.cont[it.k];
        else dados.cont[it.k] = { v: Math.max(0, r3(v)), t: Date.now() };
        salvar();
        montar();
        render();
        mostrarDesfazer(`${it.nome}: ${v == null ? "sem contagem" : fmt(Math.max(0, r3(v))) + " " + (it.un || "")}`);
    }
    let toastT;
    function mostrarDesfazer(msg) {
        $("#ct-toast-msg").textContent = msg;
        $("#ct-toast").hidden = false;
        clearTimeout(toastT);
        toastT = setTimeout(() => ($("#ct-toast").hidden = true), 4500);
    }
    $("#ct-toast-undo").addEventListener("click", () => {
        if (!desfazer) return;
        if (desfazer.antes) dados.cont[desfazer.k] = desfazer.antes;
        else delete dados.cont[desfazer.k];
        desfazer = null;
        salvar();
        montar();
        render();
        $("#ct-toast").hidden = true;
    });
    const itemPorChave = (k) => itens.find((i) => i.k === k);

    $("#ct-lista").addEventListener("click", (e) => {
        if (e.target.closest('[data-a="novo-busca"]')) {
            abrirEdicao(null, f.busca);
            return;
        }
        const b = e.target.closest("[data-a]");
        const row = e.target.closest(".ct-row");
        if (!b || !row) return;
        const it = itemPorChave(row.dataset.k);
        if (!it) return;
        if (b.dataset.a === "mais") definir(it, (it.cont || 0) + 1);
        else if (b.dataset.a === "menos") definir(it, Math.max(0, (it.cont || 0) - 1));
        else abrirTeclado(it);
    });

    /* filtros */
    $("#ct-setor").addEventListener("change", (e) => {
        f.setor = e.target.value;
        f.limite = 60;
        render();
    });
    $("#ct-situacao").addEventListener("change", (e) => {
        f.sit = e.target.value;
        f.limite = 60;
        render();
    });
    function buscar(v) {
        f.busca = v;
        f.limite = 60;
        if ($("#ct-busca").value !== v) $("#ct-busca").value = v;
        render();
    }
    $("#ct-busca").addEventListener("input", (e) => buscar(e.target.value));
    window.addEventListener("estoque:busca", (e) => buscar(e.detail || ""));
    function enterAbre(e) {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const q = norm(e.target.value);
        if (!q) return;
        const exato = itens.find((i) => i.codigo && norm(i.codigo) === q);
        const achados = exato ? [exato] : filtrados();
        if (achados.length === 1) abrirTeclado(achados[0]);
        else if (!achados.length) window.Estoque?.aviso("Produto não encontrado.", "error");
        else window.Estoque?.aviso(`${achados.length} produtos — refine a busca.`);
    }
    $("#ct-busca").addEventListener("keydown", enterAbre);
    $("#busca-global").addEventListener("keydown", (e) => {
        if (location.hash === "#contagem") enterAbre(e);
    });
    $("#ct-limpar").addEventListener("click", () => {
        f.setor = f.sit = "";
        $("#busca-global").value = "";
        buscar("");
    });
    $("#ct-mais").addEventListener("click", () => {
        f.limite += 100;
        render();
    });
    $("#ct-nome").value = dados.nome;
    $("#ct-nome").addEventListener("change", (e) => {
        dados.nome = e.target.value.trim() || "Contagem " + hoje();
        salvar();
    });

    /* ---------------------------------------------------------
     Janelas
     --------------------------------------------------------- */
    let focoAntes = null;
    function abrir(id) {
        focoAntes = document.activeElement;
        $(id).hidden = false;
    }
    function fechar(id) {
        if (id === "#ct-pad") pararFoto();
        $(id).hidden = true;
        if (focoAntes && focoAntes.focus) focoAntes.focus();
    }
    for (const id of ["#ct-pad", "#ct-edit", "#ct-conf"]) {
        $(id).addEventListener("click", (e) => {
            if (e.target === $(id)) fechar(id);
        });
    }
    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        for (const id of ["#ct-conf", "#ct-edit", "#ct-pad"])
            if (!$(id).hidden) return fechar(id);
    });
    let confOk = null;
    function confirmar(tit, msg, ok) {
        $("#ct-c-tit").textContent = tit;
        $("#ct-c-msg").textContent = msg;
        confOk = ok;
        abrir("#ct-conf");
        setTimeout(() => $("#ct-c-sim").focus(), 30);
    }
    $("#ct-c-sim").addEventListener("click", () => {
        fechar("#ct-conf");
        confOk && confOk();
    });
    $("#ct-c-nao").addEventListener("click", () => fechar("#ct-conf"));

    /* ---------- teclado ---------- */
    let padIt = null,
        padV = "";
    $("#ct-teclas").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"]
        .map((k) => `<button type="button" data-k="${k}">${k}</button>`)
        .join("");
    function padMostrar() {
        const it = padIt,
            n = num(padV) || 0;
        $("#ct-p-val").textContent = padV || "0";
        $("#ct-p-un").textContent = it.un || "";
        $("#ct-p-somar").textContent = `Somar +${fmt(n)}`;
        $("#ct-p-ficar").textContent = `Ficar ${fmt(n)}`;
        const total = (it.cont || 0) + n;
        let h =
            it.cont == null
                ? "Ainda não contado"
                : `Já contado: <b>${fmt(it.cont)}</b><br>Somando fica ${fmt(total)}`;
        if (it.emb)
            h += `<br>${fmt(it.emb)} por ${esc(it.un || "emb.")} → ${fmt((it.cont == null ? n : total) * it.emb)} un.`;
        $("#ct-p-prev").innerHTML = h;
    }
    function abrirTeclado(it) {
        pararFoto();
        padIt = it;
        padV = "";
        $("#ct-p-info").textContent = [it.setor, it.codigo ? "Cód. " + it.codigo : "", it.endereco].filter(Boolean).join(" · ");
        $("#ct-p-nome").textContent = it.nome;
        $("#ct-p-saldo").textContent =
            `Saldo na planilha: ${fmt(it.saldo)} ${it.un || ""} · contar em ${unNome(it.un)}` +
            (it.rec ? ` · recomendável ${fmt(it.rec)}` : "");
        const kg = it.un === "KG";
        $("#ct-kg").hidden = !kg;
        $("#ct-cam").hidden = !fotoOk || kg;
        $("#ct-cam-res").hidden = true;
        $("#ct-cam-btn").disabled = false;
        $("#ct-cam-txt").textContent = "Contar pela foto";
        padMostrar();
        abrir("#ct-pad");
        setTimeout(() => $("#ct-p-somar").focus(), 30);
    }
    function tecla(k) {
        if (k === "⌫") padV = padV.slice(0, -1);
        else if (k === ",") {
            if (!padV.includes(",")) padV = (padV || "0") + ",";
        } else if (padV.length < 9) padV = padV === "0" ? k : padV + k;
        padMostrar();
    }
    $("#ct-teclas").addEventListener("click", (e) => {
        const b = e.target.closest("[data-k]");
        if (b) tecla(b.dataset.k);
    });
    $("#ct-pad").addEventListener("keydown", (e) => {
        if (/^[0-9]$/.test(e.key)) tecla(e.key);
        else if (e.key === "," || e.key === ".") tecla(",");
        else if (e.key === "Backspace") tecla("⌫");
        else if (e.key === "Enter") {
            if (e.target.closest(".ct-dlg__foot, #ct-cam")) return;
            (e.shiftKey ? $("#ct-p-ficar") : $("#ct-p-somar")).click();
        } else return;
        e.preventDefault();
    });
    function pronto() {
        fechar("#ct-pad");
        if (f.busca) {
            $("#busca-global").value = "";
            buscar("");
        }
        if (matchMedia("(pointer:fine)").matches) $("#ct-busca").focus();
    }
    $("#ct-p-somar").addEventListener("click", () => {
        const n = num(padV);
        if (n == null) return fechar("#ct-pad");
        definir(padIt, (padIt.cont || 0) + n);
        pronto();
    });
    $("#ct-p-ficar").addEventListener("click", () => {
        definir(padIt, num(padV) ?? 0);
        pronto();
    });
    $("#ct-p-fechar").addEventListener("click", () => fechar("#ct-pad"));
    $("#ct-p-editar").addEventListener("click", () => {
        const it = padIt;
        fechar("#ct-pad");
        abrirEdicao(it);
    });

    /* ---------- contar pela foto ----------
       Funciona quando o site está aberto dentro do Claude (usa a conta
       do Claude de quem está vendo). Fora dele o botão não aparece. */
    let amostra = null,
        fotoOk = false,
        fotoCtl = null,
        fotoUrl = null;
    function pararFoto() {
        if (fotoCtl) fotoCtl.abort();
        fotoCtl = null;
        if (fotoUrl) URL.revokeObjectURL(fotoUrl);
        fotoUrl = null;
    }
    if (window.claude && typeof window.claude.use === "function") {
        window.claude
            .use("sample")
            .then(async (s) => {
                amostra = s;
                const l = s ? await s.limits().catch(() => null) : null;
                fotoOk = !!(l && l.images);
                if (fotoOk) $("#ct-cam-file").accept = l.images.mediaTypes.join(",");
            })
            .catch(() => {});
    }
    $("#ct-cam-btn").addEventListener("click", () => $("#ct-cam-file").click());
    $("#ct-cam-file").addEventListener("change", async () => {
        const arq = $("#ct-cam-file").files[0];
        $("#ct-cam-file").value = "";
        if (!arq || !padIt || !amostra) return;
        const it = padIt;
        pararFoto();
        fotoUrl = URL.createObjectURL(arq);
        $("#ct-cam-img").src = fotoUrl;
        $("#ct-cam-res").hidden = false;
        $("#ct-cam-msg").textContent = "Contando… leva alguns segundos.";
        $("#ct-cam-btn").disabled = true;
        $("#ct-cam-txt").textContent = "Contando…";
        const ctl = (fotoCtl = new AbortController());
        const pedido = `Você está ajudando a contar o estoque de uma padaria.
Produto: "${it.nome}"
Unidade de contagem: ${it.un || "UN"} (${unNome(it.un)})${it.endereco ? "\nEndereço no depósito: " + it.endereco : ""}

Conte quantas ${unNome(it.un)} desse produto aparecem na foto. Conte só o que dá para ver de fato; não invente o que pode estar escondido atrás ou embaixo, mas avise na observação se parecer haver mais itens escondidos ou empilhados. Se a foto não mostrar esse produto, responda quantidade 0 e explique na observação.

Responda só com JSON, por exemplo: {"quantidade": 12, "confianca": "alta", "observacao": "duas fileiras de 6 caixas"}
confianca deve ser "alta", "media" ou "baixa". observacao: uma frase curta em português.`;
        try {
            const r = await amostra.json(pedido, { images: arq, signal: ctl.signal });
            if (ctl !== fotoCtl || padIt !== it) return;
            const n = num(r && r.quantidade);
            if (n == null) throw { code: "invalid_json" };
            padV = String(Math.max(0, n)).replace(".", ",");
            padMostrar();
            const cf = { alta: "boa certeza", media: "certeza média", baixa: "pouca certeza, melhor conferir" }[norm(r.confianca)] || "";
            $("#ct-cam-msg").innerHTML =
                `Contei <b>${esc(fmt(n))} ${esc(unNome(it.un))}</b>${cf ? " (" + esc(cf) + ")" : ""}. ${esc(r.observacao || "")}<br>Confira e toque em Somar ou Ficar.`;
        } catch (e) {
            if (ctl !== fotoCtl) return;
            const c = e && e.code;
            if (c === "cancelled") return;
            if (["not_granted", "sampling_disabled", "images_unavailable", "not_declared", "capability_disabled", "capability_removed"].includes(c)) {
                fotoOk = false;
                $("#ct-cam-msg").textContent = "A contagem por foto não foi liberada. Continue pelo teclado.";
            } else
                $("#ct-cam-msg").textContent =
                    {
                        rate_limited: "Muitas fotos seguidas ou limite de uso atingido. Tente daqui a pouco.",
                        image_rejected: "Não consegui abrir essa foto. Tire outra.",
                        refused: "Não consegui contar essa foto. Tente outra.",
                    }[c] || "Não consegui contar agora. Tente de novo.";
        } finally {
            if (ctl === fotoCtl) {
                $("#ct-cam-btn").disabled = false;
                $("#ct-cam-txt").textContent = "Tirar outra foto";
                fotoCtl = null;
            }
        }
    });

    /* ---------- editar / adicionar produto ---------- */
    let editIt = null;
    const CAMPOS = ["#ct-e-nome", "#ct-e-setor", "#ct-e-un", "#ct-e-cod", "#ct-e-end", "#ct-e-saldo", "#ct-e-rec"];
    function abrirEdicao(it, sugestao) {
        editIt = it;
        const daPlanilha = it && !it.extra;
        $("#ct-e-tit").textContent = it ? "Produto" : "Adicionar produto";
        $("#ct-e-aviso").textContent = daPlanilha
            ? "Os dados deste produto vêm da planilha importada. Aqui você só ajusta quantas unidades vêm em cada embalagem."
            : it
              ? "Produto cadastrado aqui na contagem."
              : "Para um item que ainda não está na planilha. Ele aparece só na Contagem.";
        for (const c of CAMPOS) $(c).disabled = !!daPlanilha;
        const sCod = sugestao && /^\d+$/.test(sugestao);
        $("#ct-e-nome").value = it ? it.nome : sugestao && !sCod ? sugestao : "";
        $("#ct-e-setor").value = it ? it.setor : f.setor || setores()[0] || "";
        $("#ct-e-un").value = it ? it.un : "UN";
        $("#ct-e-cod").value = it ? it.codigo || "" : sCod ? sugestao : "";
        $("#ct-e-end").value = it ? it.endereco || "" : "";
        $("#ct-e-saldo").value = it && it.saldo != null ? fmt(it.saldo) : "";
        $("#ct-e-rec").value = it && it.rec != null ? fmt(it.rec) : "";
        $("#ct-e-emb").value = it && it.emb != null ? fmt(it.emb) : "";
        $("#ct-e-excluir").hidden = !(it && it.extra);
        abrir("#ct-edit");
        setTimeout(() => (daPlanilha ? $("#ct-e-emb") : $("#ct-e-nome")).focus(), 30);
    }
    $("#ct-e-form").addEventListener("submit", (e) => {
        e.preventDefault();
        const emb = num($("#ct-e-emb").value);
        let k;
        if (editIt && !editIt.extra) {
            k = editIt.k;
        } else {
            const nome = $("#ct-e-nome").value.trim();
            const setor = $("#ct-e-setor").value.trim() || "Outros";
            if (!nome) return;
            const un = $("#ct-e-un").value.trim().toUpperCase();
            const nomeBruto = un ? `${nome} (${un})` : nome;
            k = chaveDe(setor, nomeBruto);
            if ((!editIt || editIt.k !== k) && itens.some((i) => i.k === k)) {
                window.Estoque?.aviso("Já existe um produto com esse nome nesse setor.", "error");
                return;
            }
            const novo = {
                k,
                nome,
                un,
                setor,
                codigo: $("#ct-e-cod").value.trim() || null,
                endereco: $("#ct-e-end").value.trim() || null,
                saldo: num($("#ct-e-saldo").value),
                rec: num($("#ct-e-rec").value),
            };
            if (editIt) {
                dados.extras = dados.extras.filter((x) => x.k !== editIt.k);
                if (editIt.k !== k && dados.cont[editIt.k]) {
                    dados.cont[k] = dados.cont[editIt.k];
                    delete dados.cont[editIt.k];
                }
                if (editIt.k !== k) delete dados.emb[editIt.k];
            }
            dados.extras.push(novo);
        }
        if (emb) dados.emb[k] = emb;
        else delete dados.emb[k];
        salvar();
        montar();
        fechar("#ct-edit");
        render();
        window.Estoque?.aviso(editIt ? "Produto atualizado." : "Produto adicionado à contagem.", "ok");
    });
    $("#ct-e-cancelar").addEventListener("click", () => fechar("#ct-edit"));
    $("#ct-e-excluir").addEventListener("click", () => {
        const it = editIt;
        confirmar("Excluir produto?", `“${it.nome}” sai da contagem.`, () => {
            dados.extras = dados.extras.filter((x) => x.k !== it.k);
            delete dados.cont[it.k];
            delete dados.emb[it.k];
            salvar();
            montar();
            fechar("#ct-edit");
            render();
        });
    });
    $("#ct-novo").addEventListener("click", () => abrirEdicao(null, f.busca));

    /* ---------- nova contagem / atualizar saldos ---------- */
    $("#ct-zerar").addEventListener("click", () =>
        confirmar(
            "Começar nova contagem?",
            "Todas as quantidades contadas serão apagadas (os produtos continuam). Exporte antes se quiser guardar.",
            () => {
                dados.cont = {};
                dados.nome = "Contagem " + hoje();
                $("#ct-nome").value = dados.nome;
                desfazer = null;
                salvar();
                montar();
                render();
                window.Estoque?.aviso("Nova contagem iniciada.", "ok");
            },
        ),
    );
    $("#ct-aplicar").addEventListener("click", () => {
        const n = itens.filter((i) => !i.extra && i.cont != null).length;
        if (!n) return window.Estoque?.aviso("Nenhum produto da planilha foi contado ainda.", "error");
        confirmar(
            "Atualizar saldos com a contagem?",
            `O "Saldo Atual" de ${n} produto(s) passa a ser a quantidade contada. Dashboard, Produtos e Relatórios mudam junto. Depois a contagem é zerada. Exporte antes se quiser guardar.`,
            () => {
                const feito = window.Estoque.aplicarContagem((p) => {
                    const c = dados.cont[chaveDe(p.setor, p.nome)];
                    return c ? c.v : null;
                });
                for (const it of itens) if (it.extra && dados.cont[it.k]) {
                    const x = dados.extras.find((e) => e.k === it.k);
                    if (x) x.saldo = dados.cont[it.k].v;
                }
                dados.cont = {};
                dados.nome = "Contagem " + hoje();
                $("#ct-nome").value = dados.nome;
                salvar();
                montar();
                render();
                window.Estoque?.aviso(`Saldos atualizados em ${feito} produto(s).`, "ok");
            },
        );
    });

    /* ---------- exportar Excel (.xlsx feito com o JSZip do site) ---------- */
    const xml = (s) =>
        String(s ?? "")
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
            .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const coluna = (i) => {
        let s = "";
        for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
        return s;
    };
    function planilhaXml(linhas, larguras) {
        const cols = `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
        const corpo = linhas
            .map(
                (l, r) =>
                    `<row r="${r + 1}">${l
                        .map((v, c) => {
                            const ref = coluna(c) + (r + 1);
                            if (v == null || v === "") return "";
                            if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
                            return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
                        })
                        .join("")}</row>`,
            )
            .join("");
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${corpo}</sheetData></worksheet>`;
    }
    async function gerarXlsx(abas) {
        const zip = new JSZip();
        const ns = "http://schemas.openxmlformats.org";
        zip.file(
            "[Content_Types].xml",
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${abas.map((a, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
        );
        zip.file(
            "_rels/.rels",
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        );
        zip.file(
            "xl/workbook.xml",
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${abas.map((a, i) => `<sheet name="${xml(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
        );
        zip.file(
            "xl/_rels/workbook.xml.rels",
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships">${abas.map((a, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
        );
        abas.forEach((a, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, planilhaXml(a.linhas, a.larguras)));
        return zip.generateAsync({
            type: "blob",
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
    }
    function linhasExport(filtro) {
        const cab = ["Setor", "Código", "Produto", "Unidade", "Endereço", "Saldo planilha", "Contado", "Diferença", "Situação", "Un. por embalagem", "Total em unidades", "Recomendável", "Contado em"];
        const ordS = setores();
        const lista = itens
            .filter(filtro || (() => true))
            .sort((a, b) => ordS.indexOf(a.setor) - ordS.indexOf(b.setor) || a.nome.localeCompare(b.nome, "pt-BR"));
        return [
            cab,
            ...lista.map((it) => {
                const s = situacao(it);
                const d = it.cont != null && it.saldo != null ? r3(it.cont - it.saldo) : "";
                return [
                    it.setor,
                    it.codigo || "",
                    it.nome,
                    it.un,
                    it.endereco || "",
                    it.saldo ?? "",
                    it.cont ?? "",
                    d,
                    s === "pend" ? "Não contado" : s === "ok" ? "Confere" : s === "dn" ? "Contado" : d > 0 ? "Sobra" : "Falta",
                    it.emb ?? "",
                    it.emb && it.cont != null ? r3(it.cont * it.emb) : "",
                    it.rec ?? "",
                    it.cont != null && it.t ? new Date(it.t).toLocaleString("pt-BR") : "",
                ];
            }),
        ];
    }
    async function baixar(nomeArq, blob) {
        // Dentro do Claude o download passa pela permissão da página.
        if (window.claude && typeof window.claude.use === "function") {
            const dl = await window.claude.use("downloads").catch(() => null);
            if (dl) {
                try {
                    await dl.save({ filename: nomeArq, data: blob });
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
        a.download = nomeArq;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return true;
    }
    $("#ct-exportar").addEventListener("click", async () => {
        const btn = $("#ct-exportar");
        btn.disabled = true;
        try {
            const larg = [20, 10, 42, 8, 18, 13, 10, 10, 12, 15, 15, 13, 18].map(Number);
            const blob = await gerarXlsx([
                { nome: "Contagem", linhas: linhasExport(), larguras: larg },
                { nome: "Diferenças", linhas: linhasExport((i) => situacao(i) === "dv"), larguras: larg },
                { nome: "Não contados", linhas: linhasExport((i) => situacao(i) === "pend"), larguras: larg },
            ]);
            const nome = (dados.nome || "contagem").replace(/[^\w\- ]+/g, "-").replace(/\s+/g, " ").trim() || "contagem";
            if (await baixar(nome + ".xlsx", blob)) window.Estoque?.aviso("Planilha da contagem gerada.", "ok");
        } catch {
            window.Estoque?.aviso("Não consegui gerar o arquivo aqui.", "error");
        } finally {
            btn.disabled = false;
        }
    });

    /* ---------------------------------------------------------
     Início
     --------------------------------------------------------- */
    function atualizar() {
        montar();
        if (f.setor && !setores().includes(f.setor)) f.setor = "";
        render();
    }
    window.addEventListener("estoque:dados", atualizar);
    window.addEventListener("padaria:sync", (e) => {
        if (!(e.detail || []).includes(CHAVE)) return;
        try {
            const s = JSON.parse(localStorage.getItem(CHAVE) || "null");
            dados = { nome: "Contagem " + hoje(), cont: {}, emb: {}, extras: [], ...(s || {}) };
        } catch {
            /* ignora */
        }
        $("#ct-nome").value = dados.nome;
        atualizar();
    });
    window.addEventListener("hashchange", () => {
        if (location.hash === "#contagem") {
            $("#busca-global").value = f.busca;
            render();
        }
    });
    function iniciar() {
        atualizar();
        $("#ct-nota").textContent =
            "A contagem fica salva neste aparelho e continua valendo quando você importa uma planilha nova.";
        if (location.hash === "#contagem") $("#busca-global").value = f.busca;
    }
    // app.js começa no DOMContentLoaded; esperamos ele terminar.
    if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", () => setTimeout(iniciar, 0));
    else setTimeout(iniciar, 0);
})();
