// Funções comuns às Edge Functions do Aulão de Pilates - Edição Verão.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import QRCode from "npm:qrcode@1.5.4";
import { assuntoEmail, montarEmail } from "./email.ts";

export const SITE = Deno.env.get("SITE_URL") || "https://aulaopilatesverao.ymnegocios.com.br";
export const SUPORTE = Deno.env.get("SUPORTE_WHATSAPP") ?? ""; // só dígitos, com DDI: 5531...

export const cors = {
  "Access-Control-Allow-Origin": SITE || "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-checkin-pin",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

export const db = () =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

// ---------- Mercado Pago ----------
// SEGURANÇA: a conta do Mercado Pago é da Nayara. Este sistema só pode CRIAR COBRANÇAS e LER PAGAMENTOS.
// Qualquer outra chamada (reembolso, transferência, payout, saldo, dados da conta) é recusada aqui,
// antes de sair do servidor. Reembolsos e saques são feitos só pela Nayara, no app do Mercado Pago.
const MP = "https://api.mercadopago.com";
const PERMITIDAS: Array<[string, RegExp]> = [
  ["POST", /^\/v1\/payments$/],                    // criar cobrança Pix
  ["POST", /^\/checkout\/preferences$/],           // criar página de pagamento com cartão
  ["GET", /^\/v1\/payments\/\d+$/],                 // ler um pagamento
  ["GET", /^\/v1\/payments\/search\?[\w=&.%-]+$/],  // procurar pagamentos de um pedido
];

export async function mp(method: "GET" | "POST", path: string, body?: unknown, idem?: string) {
  if (!PERMITIDAS.some(([m, r]) => m === method && r.test(path))) throw new Error(`Chamada ao Mercado Pago não permitida: ${method} ${path}`);
  if (method === "POST" && path === "/v1/payments" && (body as { payment_method_id?: string })?.payment_method_id !== "pix")
    throw new Error("Só cobranças Pix podem ser criadas por /v1/payments");
  const r = await fetch(MP + path, {
    method,
    headers: {
      Authorization: `Bearer ${Deno.env.get("MP_ACCESS_TOKEN")}`,
      "Content-Type": "application/json",
      ...(idem ? { "X-Idempotency-Key": idem } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Pago ${method} ${path.split("?")[0]} ${r.status}: ${JSON.stringify(out?.message ?? out?.cause ?? out).slice(0, 300)}`);
  return out;
}

// Confere a assinatura do aviso (x-signature) com a chave secreta do webhook.
export async function assinaturaValida(req: Request, dataId: string) {
  const segredo = Deno.env.get("MP_WEBHOOK_SECRET");
  if (!segredo) return false;
  const sig = req.headers.get("x-signature") ?? "";
  const reqId = req.headers.get("x-request-id") ?? "";
  const partes = Object.fromEntries(sig.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  if (!partes.ts || !partes.v1) return false;
  const manifesto = `id:${dataId.toLowerCase()};request-id:${reqId};ts:${partes.ts};`;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(manifesto)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.length === partes.v1.length && hex.split("").every((c, i) => c === partes.v1[i]);
}

type Pedido = Record<string, any>;

// Aplica o estado de um pagamento do Mercado Pago ao pedido. Só confia no que veio de GET /v1/payments.
export async function aplicarPagamento(sb: SupabaseClient, pag: Record<string, any>) {
  const pedidoId = String(pag?.external_reference ?? "");
  if (!/^[0-9a-f-]{36}$/.test(pedidoId)) return null;
  const { data: ped } = await sb.from("pedidos").select("*").eq("id", pedidoId).maybeSingle();
  if (!ped) return null;

  const status = String(pag.status ?? "");
  await sb.from("pedidos").update({ mp_status: status }).eq("id", ped.id);

  if (status === "approved" && ped.status !== "pago") {
    // O valor pago precisa bater com o pedido (tolerância de 1 centavo)
    if (Math.abs(Math.round(Number(pag.transaction_amount) * 100) - ped.valor_centavos) > 1) {
      console.error("Valor divergente", ped.id, pag.id, pag.transaction_amount);
      return ped;
    }
    const { data: atual } = await sb.from("pedidos")
      .update({ status: "pago", pago_em: new Date().toISOString(), mp_payment_id: String(pag.id) })
      .eq("id", ped.id).neq("status", "pago").select().maybeSingle();
    if (atual) await emitirEEnviar(sb, atual);
    return atual ?? ped;
  }
  if (["refunded", "charged_back"].includes(status) && ped.status === "pago" && String(pag.id) === ped.mp_payment_id) {
    await sb.from("pedidos").update({ status: "reembolsado" }).eq("id", ped.id);
    await sb.from("ingressos").delete().eq("pedido_id", ped.id).is("usado_em", null);
  }
  if (status === "cancelled" && ped.status === "pendente" && ped.metodo === "pix") {
    await sb.from("pedidos").update({ status: "cancelado" }).eq("id", ped.id); // Pix expirou sem pagamento
  }
  return ped;
}

// Procura no Mercado Pago um pagamento aprovado para o pedido (plano B se o aviso não chegar).
export async function conferirNoMercadoPago(sb: SupabaseClient, ped: Pedido) {
  const r = await mp("GET", `/v1/payments/search?external_reference=${ped.id}&sort=date_created&criteria=desc`);
  const lista = (r?.results ?? []) as Record<string, any>[];
  const aprovado = lista.find((p) => p.status === "approved");
  if (aprovado) return aplicarPagamento(sb, aprovado);
  return ped;
}

export async function emitirEEnviar(sb: SupabaseClient, ped: Pedido) {
  const { data: ingressos } = await sb.rpc("gerar_ingressos", { p_pedido: ped.id });
  const lista = (ingressos ?? []) as { codigo: string; tipo: string }[];
  if (lista.length) await enviarIngressos(sb, ped, lista);
  return lista;
}

// ---------- E-mail do ingresso (Resend) ----------
export async function enviarIngressos(sb: SupabaseClient, ped: Pedido, ingressos: { codigo: string; tipo: string }[]) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) { console.error("RESEND_API_KEY ausente: e-mail não enviado", ped.id); return false; }
  const link = `${SITE}/ingresso.html?pedido=${ped.id}&t=${ped.token_acesso}`;
  const anexos = await Promise.all(ingressos.map(async (ing, i) => ({
    filename: `ingresso-${ing.codigo}.png`,
    content: (await QRCode.toDataURL(ing.codigo, { width: 360, margin: 2 })).split(",")[1],
    content_id: `qr${i}`,
  })));
  const html = montarEmail({ nome: ped.nome, ingressos, link, site: SITE, suporte: SUPORTE });
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `ingresso-${ped.id}-${ped.emails_enviados ?? 0}` },
    body: JSON.stringify({
      from: Deno.env.get("EMAIL_FROM") || "Aulão de Pilates <ingressos@ymnegocios.com.br>",
      to: [ped.email],
      ...(Deno.env.get("EMAIL_REPLY_TO") ? { reply_to: Deno.env.get("EMAIL_REPLY_TO") } : {}),
      subject: assuntoEmail(ingressos.length),
      html,
      attachments: anexos,
    }),
  }).catch((e) => { console.error("Resend", e); return null; });
  const ok = !!r?.ok;
  if (!ok) console.error("Resend falhou", ped.id, r?.status, await r?.text().catch(() => ""));
  else await sb.from("pedidos").update({ email_enviado_em: new Date().toISOString(), emails_enviados: (ped.emails_enviados ?? 0) + 1 }).eq("id", ped.id);
  return ok;
}

export const formatarFone = (d: string) => {
  const n = d.replace(/^55/, "");
  return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : d;
};

export const escapar = (v: string) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
