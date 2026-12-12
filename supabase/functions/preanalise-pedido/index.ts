import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/* Pré-análise gratuita YM (12/12/2026)
   Formulário público em ymnegocios.com.br/preanalise/ (link da bio → /links/).
   Grava em public.preanalise_pedidos, cria aviso no sino da Central YM (central_ym_inbox, kind PRE_ANALISE)
   e manda e-mail para a equipe interna (vos_internal_access) via Resend. Entrega em até 24h pelo WhatsApp. */

const FROM = "Central YM <acesso@ymnegocios.com.br>";
const SITE = "https://ymnegocios.com.br";
const TZ = "America/Sao_Paulo";
const CONSENT_TEXT = "Autorizo a YM Marketing & Negócios a usar estes dados para preparar e me enviar a pré-análise gratuita pelo WhatsApp.";
const allowed = new Set(["https://ymnegocios.com.br", "https://www.ymnegocios.com.br", "http://localhost:8765", "http://localhost:8000"]);

const cors = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowed.has(origin) ? origin : SITE,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Vary": "Origin",
});
const reply = (s: number, b: unknown, o: string | null) => new Response(JSON.stringify(b), { status: s, headers: cors(o) });
const clean = (v: unknown, max: number) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));

async function hmac(secret: string, value: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

function emailHtml(p: { empresa: string; localizacao: string; whatsapp: string; quando: string; origem: string }) {
  const wa = `https://wa.me/${p.whatsapp}`;
  const loc = /^https?:\/\//i.test(p.localizacao) ? `<a href="${esc(p.localizacao)}" style="color:#484DCF">${esc(p.localizacao)}</a>` : esc(p.localizacao);
  const row = (k: string, v: string) => `<tr><td style="padding:8px 0;font-size:13px;color:#53677a;width:130px;vertical-align:top">${k}</td><td style="padding:8px 0;font-size:15px;color:#0A2540;font-weight:700">${v}</td></tr>`;
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f2f5f8;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 10px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #dfe7ef">
<tr><td bgcolor="#484DCF" style="background:#484DCF;padding:22px 26px"><p style="margin:0;font-size:11px;letter-spacing:1.2px;font-weight:700;color:#DFE1FA">NOVO PEDIDO · PRÉ-ANÁLISE GRATUITA</p><h1 style="margin:8px 0 0;font-size:22px;line-height:28px;color:#fff">${esc(p.empresa)}</h1></td></tr>
<tr><td style="padding:20px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${row("Empresa", esc(p.empresa))}${row("Onde achar", loc)}${row("WhatsApp", esc(p.whatsapp))}${row("Recebido em", esc(p.quando))}${p.origem ? row("Origem", esc(p.origem)) : ""}</table>
<p style="margin:16px 0;font-size:14px;line-height:22px;color:#53677a">Prazo combinado: entregar em até <b>24 horas</b> pelo WhatsApp.</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#25D366" style="border-radius:10px"><a href="${wa}" style="display:inline-block;padding:13px 20px;color:#fff;text-decoration:none;font-weight:800;font-size:14px">Abrir conversa no WhatsApp</a></td></tr></table></td></tr>
<tr><td style="border-top:1px solid #edf1f5;padding:14px 26px;font-size:11px;line-height:17px;color:#81909e">Aviso interno automático. O pedido também aparece no sino da Central YM.</td></tr></table></td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST" || !origin || !allowed.has(origin)) return reply(403, { error: "origin_not_allowed" }, origin);

  const su = Deno.env.get("SUPABASE_URL"), sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), rk = Deno.env.get("RESEND_API_KEY");
  if (!su || !sk) return reply(503, { error: "storage_unavailable" }, origin);
  const sb = createClient(su, sk, { auth: { persistSession: false, autoRefreshToken: false } });

  let b: Record<string, unknown>;
  try { const raw = await req.text(); if (raw.length > 4000) return reply(413, { error: "payload_too_large" }, origin); b = JSON.parse(raw); }
  catch { return reply(400, { error: "invalid_json" }, origin); }

  if (clean(b.website, 100)) return reply(200, { ok: true }, origin); // honeypot
  if (b.consent !== true) return reply(400, { error: "consent_required" }, origin);
  const empresa = clean(b.empresa, 120);
  const localizacao = clean(b.localizacao, 300);
  let whatsapp = String(b.whatsapp ?? "").replace(/\D/g, "");
  if (whatsapp.length === 10 || whatsapp.length === 11) whatsapp = "55" + whatsapp;
  if (empresa.length < 2) return reply(400, { error: "empresa_required" }, origin);
  if (localizacao.length < 3) return reply(400, { error: "localizacao_required" }, origin);
  if (!/^[0-9]{12,13}$/.test(whatsapp)) return reply(400, { error: "whatsapp_invalid" }, origin);
  const source = clean(b.source_page, 200);
  const origem = clean(b.origem, 80);

  // Limite: 3 pedidos por IP por hora
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "sem-ip";
  const reqHash = await hmac(sk, `preanalise:${ip}`);
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await sb.from("preanalise_pedidos").select("id", { count: "exact", head: true }).eq("request_hash", reqHash).gte("created_at", since);
  if ((recent.count || 0) >= 3) return reply(429, { error: "too_many_requests" }, origin);

  const now = new Date();
  const ins = await sb.from("preanalise_pedidos").insert({
    empresa, localizacao, whatsapp, source_page: source || null, origem: origem || null,
    consent_text: CONSENT_TEXT, consent_at: now.toISOString(), request_hash: reqHash,
  }).select("id").single();
  if (ins.error) { console.error("preanalise_store", ins.error.message); return reply(503, { error: "storage_unavailable" }, origin); }

  const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(now);
  const inbox = await sb.from("central_ym_inbox").insert({
    kind: "PRE_ANALISE", title: `Pré-análise gratuita: ${empresa}`,
    message: `Onde achar: ${localizacao}\nWhatsApp: ${whatsapp}\nEntregar em até 24h.`,
  });
  if (inbox.error) console.error("preanalise_inbox", inbox.error.message);

  if (rk) {
    const q = await sb.from("vos_internal_access").select("email").eq("active", true);
    const to = [...new Set((q.data || []).map((x: any) => String(x.email || "").trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))];
    if (to.length) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${rk}`, "Content-Type": "application/json", "Idempotency-Key": `preanalise/${ins.data.id}` },
        body: JSON.stringify({
          from: FROM, to, subject: `Nova pré-análise gratuita: ${empresa}`.slice(0, 180),
          html: emailHtml({ empresa, localizacao, whatsapp, quando, origem }),
          text: `Novo pedido de pré-análise gratuita\n\nEmpresa: ${empresa}\nOnde achar: ${localizacao}\nWhatsApp: ${whatsapp}\nRecebido em: ${quando}\n\nEntregar em até 24h: https://wa.me/${whatsapp}`,
        }),
      });
      if (!r.ok) console.error("preanalise_email", r.status, (await r.text()).slice(0, 200));
    }
  }
  return reply(200, { ok: true }, origin);
});
