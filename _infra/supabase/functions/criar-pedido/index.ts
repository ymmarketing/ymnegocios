// Cria o pedido, a cobrança no Asaas e devolve o Pix (QR + copia e cola) ou o link do cartão.
import { asaas, cors, db, json, soDigitos } from "../_shared/comum.ts";

Deno.serve(async (req) => {
  let pedidoCriado: string | null = null;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  try {
    const d = await req.json();
    const tipo = ["expositor", "visitante"].includes(d.tipo) ? d.tipo : "participante";
    const metodo = d.metodo === "cartao" ? "cartao" : "pix";
    const qtd = tipo === "expositor" ? 1 : Math.min(Math.max(parseInt(d.qtd) || 1, 1), 4);
    const doc = soDigitos(d.doc);
    const fone = soDigitos(d.whatsapp);

    // Validação básica
    if (!d.nome || !/^\S+@\S+\.\S+$/.test(d.email ?? "") || fone.length < 10 || ![11, 14].includes(doc.length) || d.aceite !== true)
      return json({ erro: "Confira os dados do cadastro." }, 400);
    if (tipo === "expositor" && (!d.marca || !d.segmento)) return json({ erro: "Informe a marca e o segmento." }, 400);

    const sb = db();
    // Lote ativo do tipo, dentro do período de vendas
    const agora = new Date().toISOString();
    const { data: lotes } = await sb.from("lotes").select("*").eq("tipo", tipo).eq("ativo", true)
      .or(`inicio_vendas.is.null,inicio_vendas.lte.${agora}`).or(`fim_vendas.is.null,fim_vendas.gte.${agora}`)
      .order("preco_centavos");
    const lote = lotes?.[0];
    if (!lote) return json({ erro: "Vendas fechadas no momento." }, 409);

    const { data: vagas } = await sb.rpc("vagas_restantes", { p_lote: lote.id });
    if ((vagas ?? 0) < qtd) return json({ erro: "Não há vagas suficientes neste lote." }, 409);

    const valor = lote.preco_centavos * qtd;
    const { data: ped, error } = await sb.from("pedidos").insert({
      lote_id: lote.id, tipo, quantidade: qtd, valor_centavos: valor, metodo,
      nome: String(d.nome).slice(0, 120), email: String(d.email).slice(0, 160), whatsapp: fone,
      marca: d.marca?.slice(0, 120) ?? null, instagram: d.instagram?.slice(0, 60) ?? null, segmento: d.segmento?.slice(0, 80) ?? null,
      aceite_dados_imagem: true,
    }).select().single();
    if (error) throw error;
    pedidoCriado = ped.id;

    // Cliente e cobrança no Asaas (o CPF/CNPJ só vai para o Asaas)
    const cliente = await asaas("/customers", {
      method: "POST",
      body: JSON.stringify({ name: d.marca || d.nome, cpfCnpj: doc, email: d.email, mobilePhone: fone, notificationDisabled: true }),
    });
    const venc = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
    const site = Deno.env.get("SITE_URL") ?? "";
    const cobranca = await asaas("/payments", {
      method: "POST",
      body: JSON.stringify({
        customer: cliente.id,
        billingType: metodo === "pix" ? "PIX" : "CREDIT_CARD",
        value: valor / 100,
        dueDate: venc,
        description: `Aulão de Pilates - Edição Verão · ${qtd}x ${lote.nome}`,
        externalReference: ped.id,
        ...(metodo === "cartao" && site
          ? { callback: { successUrl: `${site}/ingresso.html?pedido=${ped.id}&t=${ped.token_acesso}`, autoRedirect: true } }
          : {}),
      }),
    });
    await sb.from("pedidos").update({ asaas_customer_id: cliente.id, asaas_payment_id: cobranca.id }).eq("id", ped.id);

    const base = { pedido: ped.id, token: ped.token_acesso, valor: valor / 100 };
    if (metodo === "pix") {
      const qr = await asaas(`/payments/${cobranca.id}/pixQrCode`);
      return json({ ...base, pix: { imagem: `data:image/png;base64,${qr.encodedImage}`, copiaCola: qr.payload, expira: qr.expirationDate } });
    }
    return json({ ...base, cartaoUrl: cobranca.invoiceUrl });
  } catch (e) {
    console.error(e);
    // Libera a vaga se a cobrança não chegou a ser criada
    if (pedidoCriado) await db().from("pedidos").update({ status: "cancelado" }).eq("id", pedidoCriado).is("asaas_payment_id", null);
    return json({ erro: "Não foi possível gerar o pagamento agora. Tente de novo em instantes." }, 500);
  }
});
