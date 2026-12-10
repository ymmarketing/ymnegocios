// Recebe os avisos do Mercado Pago. Não confia no conteúdo do aviso: confere a assinatura
// e lê o pagamento direto na API (só leitura). Aprovado → marca pago, gera ingressos e envia o e-mail.
import { aplicarPagamento, assinaturaValida, db, json, mp } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const corpo = await req.json().catch(() => ({}));
  const tipo = corpo?.type ?? u.searchParams.get("type") ?? u.searchParams.get("topic");
  const id = String(corpo?.data?.id ?? u.searchParams.get("data.id") ?? u.searchParams.get("id") ?? "");
  if (tipo !== "payment" || !/^\d+$/.test(id)) return json({ ok: true }); // outros tópicos: ignorados

  if (!(await assinaturaValida(req, u.searchParams.get("data.id") ?? id))) {
    console.error("Assinatura inválida no aviso do Mercado Pago", id);
    return json({ erro: "assinatura inválida" }, 401);
  }
  try {
    const pag = await mp("GET", `/v1/payments/${id}`);
    await aplicarPagamento(db(), pag);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ erro: "falha ao processar" }, 500); // o Mercado Pago tenta de novo
  }
});
