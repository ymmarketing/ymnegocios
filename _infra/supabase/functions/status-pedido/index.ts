// O site consulta aqui se o pagamento já caiu. Só responde com o token do próprio pedido.
import { cors, db, json } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const u = new URL(req.url);
  const id = u.searchParams.get("pedido"), t = u.searchParams.get("t");
  if (!id || !t) return json({ erro: "pedido inválido" }, 400);

  const sb = db();
  const { data: ped } = await sb.from("pedidos").select("id,status,tipo,quantidade,nome,marca,email,token_acesso").eq("id", id).maybeSingle();
  if (!ped || ped.token_acesso !== t) return json({ erro: "pedido não encontrado" }, 404);

  let codigos: string[] = [];
  if (ped.status === "pago") {
    const { data } = await sb.from("ingressos").select("codigo").eq("pedido_id", id).order("criado_em");
    codigos = (data ?? []).map((i) => i.codigo);
  }
  return json({ status: ped.status, tipo: ped.tipo, quantidade: ped.quantidade, titular: ped.marca || ped.nome, email: ped.email, codigos });
});
