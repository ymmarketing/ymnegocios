// O site consulta aqui se o pagamento já caiu. Só responde com o token do próprio pedido.
// Plano B: se o pedido ainda está pendente, confere direto no Mercado Pago (só leitura).
import { conferirNoMercadoPago, cors, db, json, SUPORTE } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const u = new URL(req.url);
  const id = u.searchParams.get("pedido"), t = u.searchParams.get("t");
  if (!id || !t || !/^[0-9a-f-]{36}$/.test(id)) return json({ erro: "pedido inválido" }, 400);

  const sb = db();
  let { data: ped } = await sb.from("pedidos").select("*").eq("id", id).maybeSingle();
  if (!ped || ped.token_acesso !== t) return json({ erro: "pedido não encontrado" }, 404);

  // Confere no Mercado Pago no máximo a cada 15 s por pedido, e só nas primeiras 24 h
  const idade = Date.now() - new Date(ped.criado_em).getTime();
  if (ped.status === "pendente" && idade < 24 * 3600e3 && u.searchParams.get("conferir") === "1") {
    try { ped = (await conferirNoMercadoPago(sb, ped)) ?? ped; } catch (e) { console.error(e); }
  }
  const { data: itens } = await sb.from("pedido_itens").select("tipo,quantidade").eq("pedido_id", id).order("tipo");
  let ingressos: { codigo: string; tipo: string }[] = [];
  if (ped.status === "pago") {
    const { data } = await sb.from("ingressos").select("codigo,tipo").eq("pedido_id", id).order("criado_em").order("codigo");
    ingressos = data ?? [];
  }
  return json({
    status: ped.status, titular: ped.nome, email: ped.email, itens: itens ?? [],
    codigos: ingressos.map((i) => i.codigo), ingressos, emailEnviado: !!ped.email_enviado_em, suporte: SUPORTE,
  });
});
