// Funções comuns às Edge Functions do Aulão Pilates.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SITE = Deno.env.get("SITE_URL") ?? "";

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

// ---------- Asaas ----------
const ASAAS = Deno.env.get("ASAAS_BASE_URL") ?? "https://api-sandbox.asaas.com/v3";

export async function asaas(path: string, init: RequestInit = {}) {
  const r = await fetch(ASAAS + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "access_token": Deno.env.get("ASAAS_API_KEY")!,
      "User-Agent": "aulao-pilates",
      ...(init.headers ?? {}),
    },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Asaas ${path} ${r.status}: ${JSON.stringify(body?.errors ?? body)}`);
  return body;
}

// ---------- E-mail do ingresso (Resend) ----------
export async function enviarIngressos(p: { email: string; nome: string; tipo: string; token: string; pedido: string; codigos: string[] }) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return; // sem chave, o ingresso continua disponível na tela de confirmação
  const link = `${SITE}/ingresso.html?pedido=${p.pedido}&t=${p.token}`;
  const lista = p.codigos.map((c) => `<li style="font:700 18px monospace">${c}</li>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;color:#1B2433;max-width:520px">
    <h2 style="color:#1E3A5F;margin:0 0 8px">AULÃO DE PILATES · <i style="color:#B8501E">edição verão</i></h2>
    <p>Olá, ${escapar(p.nome)}! Seu pagamento foi confirmado.</p>
    <p><b>Sábado, 23/01/2027</b>, chegada a partir das 7h30.</p>
    <p>${p.codigos.length > 1 ? "Seus códigos de entrada:" : "Seu código de entrada:"}</p><ul>${lista}</ul>
    <p><a href="${link}" style="background:#F2925A;color:#1B2433;padding:12px 20px;border-radius:99px;text-decoration:none;font-weight:700">Abrir ingresso com QR code</a></p>
    <p style="color:#6B7280;font-size:13px">Mostre o QR code na entrada. Cancelamento em até 7 dias após a compra, com reembolso integral.</p></div>`;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("EMAIL_FROM") ?? "Aulão de Pilates <ingressos@seudominio.com.br>",
      to: [p.email],
      subject: "Seu ingresso: Aulão de Pilates - Edição Verão",
      html,
    }),
  }).catch((e) => console.error("Resend", e));
}

export const escapar = (v: string) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
