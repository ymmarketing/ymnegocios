// Área interna da equipe do Aulão de Pilates.
// Login sem senha: código de 6 dígitos enviado por e-mail (Resend). Sessão por token (hash no banco).
// Papéis: admin (tudo) e recepcao (entrada e lista de inscritos).
import { cors, db, json } from "../_shared/comum.ts";

const enc = new TextEncoder();
const PEPPER = Deno.env.get("EQUIPE_PEPPER") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
async function hash(v: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(PEPPER + ":" + v)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
const aleatorio = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const codigo6 = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const SESSAO_DIAS = 7;

type Membro = { id: string; nome: string; email: string; papel: "admin" | "recepcao" };

async function enviarCodigo(email: string, nome: string, codigo: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) { console.error("RESEND_API_KEY ausente: código não enviado"); return false; }
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1B2433">
    <div style="background:#1E3A5F;color:#fff;padding:18px 20px;border-radius:14px 14px 0 0;font-weight:800">AULÃO de PILATES · Área da equipe</div>
    <div style="background:#FBF4EA;padding:20px;border-radius:0 0 14px 14px">
      <p>Oi, ${nome.split(" ")[0].replace(/[<>&"]/g, "")}! Seu código de acesso é:</p>
      <p style="font:700 32px 'Courier New',monospace;letter-spacing:6px;margin:10px 0">${codigo}</p>
      <p style="font-size:13px;color:#4B5563">Vale por 10 minutos. Se não foi você que pediu, ignore este e-mail.</p>
    </div></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("EMAIL_FROM") || "Aulão de Pilates <ingressos@ymnegocios.com.br>",
      to: [email], subject: `Código de acesso: ${codigo}`, html,
    }),
  }).catch(() => null);
  if (!r?.ok) console.error("Resend falhou (código)", r?.status, await r?.text().catch(() => ""));
  return !!r?.ok;
}

async function membroDaSessao(sb: ReturnType<typeof db>, req: Request): Promise<Membro | null> {
  const token = req.headers.get("x-sessao") ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const { data: s } = await sb.from("equipe_sessoes").select("id,equipe_id,expira_em").eq("token_hash", await hash(token)).maybeSingle();
  if (!s || new Date(s.expira_em) < new Date()) return null;
  const { data: m } = await sb.from("equipe").select("id,nome,email,papel,ativo").eq("id", s.equipe_id).maybeSingle();
  if (!m?.ativo) return null;
  sb.from("equipe_sessoes").update({ ultimo_uso: new Date().toISOString() }).eq("id", s.id).then(() => {});
  return { id: m.id, nome: m.nome, email: m.email, papel: m.papel };
}

const log = (sb: ReturnType<typeof db>, m: Membro | null, acao: string, detalhe: unknown = null) =>
  sb.from("equipe_log").insert({ equipe_id: m?.id ?? null, acao, detalhe }).then(() => {});

async function listaInscritos(sb: ReturnType<typeof db>) {
  const { data: peds } = await sb.from("pedidos").select("id,nome,whatsapp").eq("status", "pago");
  const mapa = new Map((peds ?? []).map((p) => [p.id, p]));
  const ids = [...mapa.keys()];
  if (!ids.length) return [];
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await sb.from("ingressos").select("id,codigo,tipo,titular,usado_em,entrada_modo,pedido_id")
      .in("pedido_id", ids.slice(i, i + 200));
    for (const g of data ?? []) {
      const p = mapa.get(g.pedido_id)!;
      out.push({ id: g.id, codigo: g.codigo, tipo: g.tipo, titular: g.titular, comprador: p.nome,
        fone4: String(p.whatsapp ?? "").slice(-4), entrada: g.usado_em, modo: g.entrada_modo });
    }
  }
  return out.sort((a, b) => String(a.titular).localeCompare(String(b.titular), "pt-BR") || String(a.codigo).localeCompare(String(b.codigo)));
}

async function darEntrada(sb: ReturnType<typeof db>, m: Membro, filtro: { codigo?: string; id?: string }, modo: string, quando?: string) {
  let q = sb.from("ingressos").select("id,codigo,tipo,titular,usado_em,pedido_id");
  q = filtro.id ? q.eq("id", filtro.id) : q.eq("codigo", String(filtro.codigo));
  const { data: ing } = await q.maybeSingle();
  if (!ing) return { resultado: "invalido", msg: "Ingresso não encontrado" };
  const { data: ped } = await sb.from("pedidos").select("status").eq("id", ing.pedido_id).maybeSingle();
  if (ped?.status !== "pago") return { resultado: "invalido", msg: "Pedido não está pago", titular: ing.titular, tipo: ing.tipo };
  const hora = (t: string) => new Date(t).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  if (ing.usado_em) return { resultado: "usado", msg: `Já usado às ${hora(ing.usado_em)}`, titular: ing.titular, tipo: ing.tipo, codigo: ing.codigo };
  const em = quando && !isNaN(Date.parse(quando)) && Date.parse(quando) <= Date.now() ? new Date(quando).toISOString() : new Date().toISOString();
  const { data: ok } = await sb.from("ingressos").update({ usado_em: em, entrada_por: m.id, entrada_modo: modo })
    .eq("id", ing.id).is("usado_em", null).select("id");
  if (!ok?.length) return { resultado: "usado", msg: "Já usado agora há pouco", titular: ing.titular, tipo: ing.tipo, codigo: ing.codigo };
  return { resultado: "ok", msg: "Entrada liberada", titular: ing.titular, tipo: ing.tipo, codigo: ing.codigo, id: ing.id, entrada: em };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": cors["Access-Control-Allow-Headers"] + ", x-sessao" } });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const sb = db();
  const d = await req.json().catch(() => ({}));
  const acao = String(d.acao ?? "");
  try {
    // ---------- Sem sessão: pedir código e entrar ----------
    if (acao === "pedir_codigo") {
      const email = String(d.email ?? "").trim().toLowerCase();
      const resposta = json({ ok: true, msg: "Se este e-mail tiver acesso, o código chega em instantes." });
      if (!emailOk(email)) return resposta;
      const { data: m } = await sb.from("equipe").select("id,nome,ativo").eq("email", email).maybeSingle();
      if (!m?.ativo) return resposta;
      const desde = new Date(Date.now() - 15 * 60e3).toISOString();
      const { count } = await sb.from("equipe_codigos").select("id", { count: "exact", head: true }).eq("equipe_id", m.id).gte("criado_em", desde);
      if ((count ?? 0) >= 3) return json({ erro: "Muitos pedidos de código. Espere 15 minutos." }, 429);
      const cod = codigo6();
      await sb.from("equipe_codigos").insert({ equipe_id: m.id, codigo_hash: await hash(cod), expira_em: new Date(Date.now() + 10 * 60e3).toISOString() });
      await enviarCodigo(email, m.nome, cod);
      return resposta;
    }
    if (acao === "entrar") {
      const email = String(d.email ?? "").trim().toLowerCase();
      const cod = String(d.codigo ?? "").replace(/\D/g, "");
      const falha = json({ erro: "Código inválido ou vencido. Peça um novo." }, 401);
      if (!emailOk(email) || cod.length !== 6) return falha;
      const { data: m } = await sb.from("equipe").select("id,nome,email,papel,ativo").eq("email", email).maybeSingle();
      if (!m?.ativo) return falha;
      const { data: c } = await sb.from("equipe_codigos").select("*").eq("equipe_id", m.id).is("usado_em", null)
        .order("criado_em", { ascending: false }).limit(1).maybeSingle();
      if (!c || new Date(c.expira_em) < new Date() || c.tentativas >= 5) return falha;
      if (c.codigo_hash !== await hash(cod)) {
        await sb.from("equipe_codigos").update({ tentativas: c.tentativas + 1 }).eq("id", c.id);
        return falha;
      }
      await sb.from("equipe_codigos").update({ usado_em: new Date().toISOString() }).eq("id", c.id);
      const token = aleatorio(32);
      await sb.from("equipe_sessoes").insert({ equipe_id: m.id, token_hash: await hash(token), expira_em: new Date(Date.now() + SESSAO_DIAS * 864e5).toISOString() });
      await log(sb, m as Membro, "entrou");
      return json({ token, membro: { nome: m.nome, email: m.email, papel: m.papel } });
    }

    // ---------- Com sessão ----------
    const m = await membroDaSessao(sb, req);
    if (!m) return json({ erro: "Sessão expirada. Entre de novo." }, 401);
    const admin = m.papel === "admin";
    const soAdmin = () => json({ erro: "Só administradoras podem fazer isso." }, 403);

    switch (acao) {
      case "eu": return json({ membro: { nome: m.nome, email: m.email, papel: m.papel } });
      case "sair": {
        const token = req.headers.get("x-sessao") ?? "";
        await sb.from("equipe_sessoes").delete().eq("token_hash", await hash(token));
        return json({ ok: true });
      }
      case "validar": {
        const cod = String(d.codigo ?? "").trim().toUpperCase();
        if (!/^AP-[A-Z0-9]{6}$/.test(cod)) return json({ resultado: "invalido", msg: "Código inválido" });
        const r = await darEntrada(sb, m, { codigo: cod }, d.modo === "manual" ? "manual" : "qr");
        await log(sb, m, "validar", { codigo: cod, resultado: r.resultado });
        return json(r);
      }
      case "entrada_manual": {
        if (!/^[0-9a-f-]{36}$/.test(String(d.id))) return json({ erro: "ingresso inválido" }, 400);
        const r = await darEntrada(sb, m, { id: d.id }, "manual");
        await log(sb, m, "entrada_manual", { id: d.id, resultado: r.resultado });
        return json(r);
      }
      case "sincronizar": { // entradas feitas sem internet, guardadas no aparelho
        const itens = Array.isArray(d.itens) ? d.itens.slice(0, 500) : [];
        const res = [];
        for (const it of itens) {
          const cod = String(it?.codigo ?? "").toUpperCase();
          if (!/^AP-[A-Z0-9]{6}$/.test(cod)) continue;
          res.push(await darEntrada(sb, m, { codigo: cod }, "offline", it?.em));
        }
        await log(sb, m, "sincronizar", { qtd: res.length });
        return json({ resultados: res });
      }
      case "desfazer_entrada": {
        if (!admin) return soAdmin();
        await sb.from("ingressos").update({ usado_em: null, entrada_por: null, entrada_modo: null }).eq("id", d.id);
        await log(sb, m, "desfazer_entrada", { id: d.id });
        return json({ ok: true });
      }
      case "inscritos": return json({ inscritos: await listaInscritos(sb), gerado_em: new Date().toISOString() });

      case "equipe_listar": {
        if (!admin) return soAdmin();
        const { data } = await sb.from("equipe").select("id,nome,email,papel,ativo,criado_em").order("criado_em");
        return json({ equipe: data ?? [] });
      }
      case "equipe_criar": {
        if (!admin) return soAdmin();
        const nome = String(d.nome ?? "").trim().slice(0, 80), email = String(d.email ?? "").trim().toLowerCase();
        const papel = d.papel === "admin" ? "admin" : "recepcao";
        if (nome.length < 2 || !emailOk(email)) return json({ erro: "Informe nome e e-mail válidos." }, 400);
        const { error } = await sb.from("equipe").insert({ nome, email, papel, criado_por: m.id });
        if (error) return json({ erro: error.code === "23505" ? "Este e-mail já tem acesso." : "Não foi possível criar." }, 400);
        await log(sb, m, "equipe_criar", { email, papel });
        return json({ ok: true });
      }
      case "equipe_atualizar": {
        if (!admin) return soAdmin();
        if (d.id === m.id && (d.ativo === false || d.papel === "recepcao")) return json({ erro: "Você não pode tirar o seu próprio acesso de administradora." }, 400);
        const mud: Record<string, unknown> = {};
        if (typeof d.ativo === "boolean") mud.ativo = d.ativo;
        if (d.papel === "admin" || d.papel === "recepcao") mud.papel = d.papel;
        await sb.from("equipe").update(mud).eq("id", d.id);
        if (mud.ativo === false) await sb.from("equipe_sessoes").delete().eq("equipe_id", d.id);
        await log(sb, m, "equipe_atualizar", { id: d.id, ...mud });
        return json({ ok: true });
      }

      case "premios": {
        const { data: pr } = await sb.from("premios").select("*").order("criado_em");
        const { data: so } = await sb.from("sorteios").select("*").order("sorteado_em", { ascending: false });
        const { count: presentes } = await sb.from("ingressos").select("id", { count: "exact", head: true }).eq("tipo", "participante").not("usado_em", "is", null);
        return json({ premios: pr ?? [], sorteios: so ?? [], presentes: presentes ?? 0 });
      }
      case "premio_criar": {
        if (!admin) return soAdmin();
        const nome = String(d.nome ?? "").trim().slice(0, 100);
        if (nome.length < 2) return json({ erro: "Dê um nome ao prêmio." }, 400);
        const quantidade = Math.min(Math.max(parseInt(d.quantidade) || 1, 1), 100);
        await sb.from("premios").insert({ nome, quantidade, patrocinador: String(d.patrocinador ?? "").trim().slice(0, 100) || null,
          descricao: String(d.descricao ?? "").trim().slice(0, 300) || null, criado_por: m.id });
        await log(sb, m, "premio_criar", { nome, quantidade });
        return json({ ok: true });
      }
      case "premio_excluir": {
        if (!admin) return soAdmin();
        const { count } = await sb.from("sorteios").select("id", { count: "exact", head: true }).eq("premio_id", d.id).eq("status", "valido");
        if (count) return json({ erro: "Este prêmio já tem ganhador. Cancele o sorteio antes." }, 400);
        await sb.from("premios").delete().eq("id", d.id);
        await log(sb, m, "premio_excluir", { id: d.id });
        return json({ ok: true });
      }
      case "sortear": {
        if (!admin) return soAdmin();
        const { data, error } = await sb.rpc("sortear_premio", { p_premio: d.premio_id, p_por: m.id, p_presentes: d.presentes !== false, p_repetir: d.repetir === true });
        if (error) {
          const msg = /premio_esgotado/.test(error.message) ? "Todas as unidades deste prêmio já foram sorteadas."
            : /sem_candidatos/.test(error.message) ? "Não há participantes que possam ganhar com essas regras." : "Não foi possível sortear.";
          return json({ erro: msg }, 400);
        }
        await log(sb, m, "sortear", { premio: d.premio_id, codigo: data?.codigo });
        return json({ sorteio: data });
      }
      case "sorteio_cancelar": {
        if (!admin) return soAdmin();
        await sb.from("sorteios").update({ status: "cancelado", motivo: String(d.motivo ?? "ausente").slice(0, 100) }).eq("id", d.id);
        await log(sb, m, "sorteio_cancelar", { id: d.id });
        return json({ ok: true });
      }
    }
    return json({ erro: "Ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: "Falha no servidor. Tente de novo." }, 500);
  }
});
