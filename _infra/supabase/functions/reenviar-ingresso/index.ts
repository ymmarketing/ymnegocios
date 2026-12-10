// Reenvia o e-mail com os ingressos de um pedido pago (botão na página do ingresso).
// Limite: 1 reenvio a cada 3 minutos e no máximo 5 e-mails por pedido.
import { cors, db, enviarIngressos, json } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const { pedido, t } = await req.json().catch(() => ({}));
  if (!pedido || !t || !/^[0-9a-f-]{36}$/.test(pedido)) return json({ erro: "pedido inválido" }, 400);

  const sb = db();
  const { data: ped } = await sb.from("pedidos").select("*").eq("id", pedido).maybeSingle();
  if (!ped || ped.token_acesso !== t) return json({ erro: "pedido não encontrado" }, 404);
  if (ped.status !== "pago") return json({ erro: "O pagamento ainda não foi confirmado." }, 409);
  if ((ped.emails_enviados ?? 0) >= 5) return json({ erro: "Limite de reenvios atingido. Fale com o suporte." }, 429);
  if (ped.email_enviado_em && Date.now() - new Date(ped.email_enviado_em).getTime() < 3 * 60e3)
    return json({ erro: "O e-mail acabou de ser enviado. Confira também a caixa de spam e promoções." }, 429);

  const { data: ingressos } = await sb.from("ingressos").select("codigo,tipo").eq("pedido_id", ped.id).order("criado_em").order("codigo");
  const ok = await enviarIngressos(sb, ped, ingressos ?? []);
  return ok ? json({ ok: true, email: ped.email }) : json({ erro: "Não foi possível enviar agora. Tente em instantes." }, 502);
});
