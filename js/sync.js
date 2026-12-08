/* =========================================================
   Padaria – sincronização entre aparelhos
   Quando o site está aberto pelo Claude, o que fica guardado no
   navegador (planilha, contagem, romaneio) também vai para a sua
   conta, e o outro aparelho puxa ao abrir ou ao voltar para a tela.
   Fora do Claude (ex.: GitHub Pages) não faz nada: cada aparelho
   guarda o seu.
   ========================================================= */
(() => {
    "use strict";

    const CHAVES = [
        "padaria-estoque-v1",
        "padaria-contagem-v1",
        "padaria-pedidos-v1",
        "padaria-pedidos-exemplo-visto",
    ];
    const CHAVE_T = "padaria-sync-t"; // quando cada chave mudou neste aparelho
    const PEDACO = 180000; // limite por documento na conta
    const inicio = Date.now();

    let ts = {};
    try {
        ts = JSON.parse(localStorage.getItem(CHAVE_T) || "{}") || {};
    } catch {
        ts = {};
    }

    let col = null;
    let aplicando = false;
    let primeiraVez = true;
    const sujo = new Set();
    let timer = null;
    let enviando = false;

    let setOrig, remOrig;
    try {
        setOrig = Storage.prototype.setItem;
        remOrig = Storage.prototype.removeItem;
    } catch {
        return;
    }
    const ehLocal = (st) => {
        try {
            return st === window.localStorage;
        } catch {
            return false;
        }
    };
    function guardarTs() {
        try {
            setOrig.call(localStorage, CHAVE_T, JSON.stringify(ts));
        } catch {
            /* ignora */
        }
    }
    function marcar(k) {
        if (aplicando) return;
        ts[k] = Date.now();
        guardarTs();
        sujo.add(k);
        agendar();
    }
    Storage.prototype.setItem = function (k, v) {
        setOrig.call(this, k, v);
        if (ehLocal(this) && CHAVES.includes(k)) marcar(k);
    };
    Storage.prototype.removeItem = function (k) {
        remOrig.call(this, k);
        if (ehLocal(this) && CHAVES.includes(k)) marcar(k);
    };

    /* ---------- aviso discreto no rodapé do menu ---------- */
    let nota = null;
    function status(txt) {
        if (!nota) {
            const pe = document.querySelector(".sidebar__foot");
            if (!pe) return;
            nota = document.createElement("div");
            nota.className = "sync-info";
            pe.prepend(nota);
        }
        nota.textContent = txt;
    }

    /* ---------- enviar para a conta ---------- */
    function agendar(ms = 1500) {
        // só envia depois de puxar a conta pela primeira vez
        if (!col || primeiraVez) return;
        clearTimeout(timer);
        timer = setTimeout(enviar, ms);
    }
    function partes(v) {
        const out = [];
        for (let i = 0; i < v.length; i += PEDACO) out.push(v.slice(i, i + PEDACO));
        return out;
    }
    async function enviar() {
        if (!col) return;
        if (enviando) return agendar();
        enviando = true;
        status("Sincronizando…");
        let falhou = false;
        for (const k of [...sujo]) {
            sujo.delete(k);
            let v = null;
            try {
                v = localStorage.getItem(k);
            } catch {
                /* ignora */
            }
            try {
                const ps = v == null ? [] : partes(v);
                for (let i = 0; i < ps.length; i++) await col.doc(k + "." + i).set({ s: ps[i] });
                await col.doc(k).set({ t: ts[k] || Date.now(), n: ps.length, vazio: v == null });
            } catch (e) {
                falhou = true;
                sujo.add(k);
                if (e && e.code === "quota_exceeded") break;
            }
        }
        enviando = false;
        if (falhou) {
            status("Sem conexão com a conta agora. Salvo neste aparelho; tento de novo.");
            agendar(15000);
        } else {
            status("Sincronizado entre celular e computador.");
            if (sujo.size) agendar();
        }
    }

    /* ---------- puxar da conta ---------- */
    async function puxar() {
        if (!col) return;
        const snap = await col.get();
        const docs = new Map(snap.docs.map((d) => [d.id, d.data()]));
        const mudou = [];
        for (const k of CHAVES) {
            const m = docs.get(k);
            // na abertura, o que este aparelho escreveu sozinho ao iniciar
            // (ex.: romaneio de exemplo) não vale mais que o da conta
            const lt = primeiraVez && (ts[k] || 0) >= inicio ? 0 : ts[k] || 0;
            if (!m) {
                if (ts[k]) sujo.add(k); // a conta ainda não tem: manda o deste aparelho
                continue;
            }
            if ((m.t || 0) > lt) {
                let v = null;
                if (!m.vazio) {
                    let s = "";
                    let ok = true;
                    for (let i = 0; i < (m.n || 0); i++) {
                        const c = docs.get(k + "." + i);
                        if (!c || typeof c.s !== "string") {
                            ok = false;
                            break;
                        }
                        s += c.s;
                    }
                    if (!ok) continue;
                    v = s;
                }
                aplicando = true;
                try {
                    if (v == null) localStorage.removeItem(k);
                    else localStorage.setItem(k, v);
                    ts[k] = m.t;
                    guardarTs();
                } catch {
                    /* ignora */
                } finally {
                    aplicando = false;
                }
                sujo.delete(k);
                mudou.push(k);
            } else if ((m.t || 0) < lt) sujo.add(k);
        }
        primeiraVez = false;
        if (mudou.length) window.dispatchEvent(new CustomEvent("padaria:sync", { detail: mudou }));
        if (sujo.size) agendar(300);
        else status("Sincronizado entre celular e computador.");
    }

    /* ---------- início ---------- */
    async function iniciar() {
        if (!window.claude || typeof window.claude.use !== "function") return;
        const [db, user] = await Promise.all([
            window.claude.use("db").catch(() => null),
            window.claude.use("user").catch(() => null),
        ]);
        const uid = user ? await user.id().catch(() => null) : null;
        if (!db || !uid) return;
        col = db.collection("data/users/" + uid);
        status("Sincronizando…");
        const limite = setTimeout(() => status("Sem conexão com a conta agora. Mostrando o que está neste aparelho."), 10000);
        try {
            await puxar();
        } catch {
            status("Sem conexão com a conta agora. Mostrando o que está neste aparelho.");
        } finally {
            clearTimeout(limite);
        }
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") puxar().catch(() => {});
            else if (sujo.size) enviar();
        });
    }
    iniciar();
})();
