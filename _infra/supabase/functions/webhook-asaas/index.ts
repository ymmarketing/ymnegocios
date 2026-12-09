// Recebe os avisos do Asaas. Pagamento confirmado → marca o pedido como pago, gera os ingressos e envia o e-mail.
import { db, enviarIngressos, json } from "../_shared/comum.ts";

const PAGO = new Set(["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"]);
const ESTORNO = new Set(["PAYMENT_REFUNDED", "PAYMENT_DELETED", "PAYMENT_OVERDUE"]);

Deno.serve(async (req) => {
  // O Asaas envia o token configurado no painel neste cabeçalho
  if (req.headers.get("asaas-access-token") !== Deno.env.get("ASAAS_WEBHOOK_TOKEN")) return json({ erro: "não autorizado" }, 401);

  const ev = await req.json().catch(() => null);
  const pagamento = ev?.payment;
  if (!pagamento?.id) return json({ ok: true });

  const sb = db();
  const { data: ped } = await sb.from("pedidos").select("*").eq("asaas_payment_id", pagamento.id).maybeSingle();
  if (!ped) return json({ ok: true }); // cobrança que não é deste site

  if (PAGO.has(ev.event) && ped.status !== "pago") {
    await sb.from("pedidos").update({ status: "pago", pago_em: new Date().toISOString() }).eq("id", ped.id);
    const { data: ingressos } = await sb.rpc("gerar_ingressos", { p_pedido: ped.id });
    await enviarIngressos({
      email: ped.email, nome: ped.nome, tipo: ped.tipo, token: ped.token_acesso, pedido: ped.id,
      codigos: (ingressos ?? []).map((i: { codigo: string }) => i.codigo),
    });
  } else if (ESTORNO.has(ev.event) && ped.status === "pendente") {
    await sb.from("pedidos").update({ status: "cancelado" }).eq("id", ped.id);
  } else if (ev.event === "PAYMENT_REFUNDED" && ped.status === "pago") {
    await sb.from("pedidos").update({ status: "reembolsado" }).eq("id", ped.id);
    await sb.from("ingressos").delete().eq("pedido_id", ped.id).is("usado_em", null);
  }
  return json({ ok: true });
});
