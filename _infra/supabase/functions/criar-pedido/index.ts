// Cria o pedido (carrinho com participantes e/ou visitantes) e a cobrança no Mercado Pago.
// Pix: devolve o QR code e o copia e cola. Cartão: devolve o link da página segura do Mercado Pago.
// O CPF vai só para o Mercado Pago (anti-fraude); não é guardado no banco.
import { cors, db, json, mp, SITE, soDigitos, SUPORTE } from "../_shared/comum.ts";

const TIPOS = ["participante", "visitante"] as const;
const MAX_POR_TIPO = 5;
const VERSAO_TERMOS = "2026-12-10";
// Cartão: a taxa do Mercado Pago é repassada ao cliente (o valor líquido fica igual ao do Pix).
// Juros do parcelamento (até 5x) são pagos pelo comprador, direto no Mercado Pago.
const TAXA_CARTAO = Number(Deno.env.get("TAXA_CARTAO") ?? "0.0498");
const MAX_PARCELAS = 5;
const precoCartao = (centavos: number) => Math.ceil(centavos / (1 - TAXA_CARTAO));

Deno.serve(async (req) => {
  let pedidoCriado: string | null = null;
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const ajuda = SUPORTE ? ` Se continuar, chame no WhatsApp (${SUPORTE.replace(/^55/, "")}).` : "";

  try {
    const d = await req.json();
    const metodo = d.metodo === "cartao" ? "cartao" : "pix";
    const cpf = soDigitos(d.doc);
    const fone = soDigitos(d.whatsapp);
    const nome = String(d.nome ?? "").trim().slice(0, 120);
    const email = String(d.email ?? "").trim().toLowerCase().slice(0, 160);

    // Carrinho: { participante: n, visitante: n }
    const qtd: Record<string, number> = {};
    for (const t of TIPOS) qtd[t] = Math.min(Math.max(parseInt(d.itens?.[t]) || 0, 0), MAX_POR_TIPO);
    const total = qtd.participante + qtd.visitante;

    if (!total) return json({ erro: "Escolha pelo menos um ingresso." }, 400);
    if (nome.split(/\s+/).length < 2 || !/^\S+@\S+\.\S+$/.test(email) || fone.length < 10 || cpf.length !== 11)
      return json({ erro: "Confira os dados: nome completo, e-mail, WhatsApp e CPF." }, 400);
    if (d.aceiteTermos !== true || d.aceiteImagem !== true)
      return json({ erro: "Para concluir, é preciso aceitar os termos e a autorização de uso de imagem." }, 400);

    const sb = db();
    const agora = new Date().toISOString();
    const itens: { lote: any; tipo: string; quantidade: number }[] = [];
    for (const t of TIPOS) {
      if (!qtd[t]) continue;
      const { data: lotes } = await sb.from("lotes").select("*").eq("tipo", t).eq("ativo", true)
        .or(`inicio_vendas.is.null,inicio_vendas.lte.${agora}`).or(`fim_vendas.is.null,fim_vendas.gte.${agora}`)
        .order("preco_centavos");
      const lote = lotes?.[0];
      if (!lote) return json({ erro: `Vendas de ${t} fechadas no momento.` }, 409);
      const { data: vagas } = await sb.rpc("vagas_restantes", { p_lote: lote.id });
      if ((vagas ?? 0) < qtd[t]) return json({ erro: `Não há ingressos de ${t} suficientes. Restam ${Math.max(vagas ?? 0, 0)}.` }, 409);
      itens.push({ lote, tipo: t, quantidade: qtd[t] });
    }
    const unit = (c: number) => (metodo === "cartao" ? precoCartao(c) : c);
    const valor = itens.reduce((s, i) => s + unit(i.lote.preco_centavos) * i.quantidade, 0);

    const { data: ped, error } = await sb.from("pedidos").insert({
      lote_id: null, tipo: "carrinho", quantidade: total, valor_centavos: valor, metodo,
      nome, email, whatsapp: fone,
      aceite_dados_imagem: true, aceite_termos: true, aceite_imagem: true, versao_termos: VERSAO_TERMOS,
    }).select().single();
    if (error) throw error;
    pedidoCriado = ped.id;
    const { error: e2 } = await sb.from("pedido_itens").insert(itens.map((i) => ({
      pedido_id: ped.id, lote_id: i.lote.id, tipo: i.tipo, quantidade: i.quantidade, preco_centavos: unit(i.lote.preco_centavos),
    })));
    if (e2) {
      if (String(e2.message ?? "").startsWith("ESGOTADO")) {
        await sb.from("pedidos").update({ status: "cancelado" }).eq("id", ped.id);
        return json({ erro: "Os ingressos esgotaram enquanto você finalizava a compra. Nada foi cobrado." }, 409);
      }
      throw e2;
    }

    const site = SITE;
    const aviso = `${Deno.env.get("SUPABASE_URL")}/functions/v1/webhook-mercadopago`;
    const descricao = itens.map((i) => `${i.quantidade}x ${i.tipo}`).join(" + ");
    const [primeiro, ...resto] = nome.split(/\s+/);
    const base = { pedido: ped.id, token: ped.token_acesso, valor: valor / 100 };

    if (metodo === "pix") {
      const expira = new Date(Date.now() + 30 * 60 * 1000).toISOString().replace("Z", "-00:00");
      const pag = await mp("POST", "/v1/payments", {
        transaction_amount: valor / 100,
        description: `Aulão de Pilates - Edição Verão · ${descricao}`,
        payment_method_id: "pix",
        external_reference: ped.id,
        notification_url: aviso,
        date_of_expiration: expira,
        payer: { email, first_name: primeiro, last_name: resto.join(" "), identification: { type: "CPF", number: cpf } },
      }, `pix-${ped.id}`);
      const td = pag?.point_of_interaction?.transaction_data ?? {};
      await sb.from("pedidos").update({ mp_payment_id: String(pag.id), mp_status: pag.status }).eq("id", ped.id);
      return json({ ...base, pix: { imagem: td.qr_code_base64 ? `data:image/png;base64,${td.qr_code_base64}` : null, copiaCola: td.qr_code, expira } });
    }

    const pref = await mp("POST", "/checkout/preferences", {
      items: itens.map((i) => ({
        id: i.tipo, title: `Aulão de Pilates - ${i.tipo === "participante" ? "Participante" : "Visitante"}`,
        quantity: i.quantidade, unit_price: unit(i.lote.preco_centavos) / 100, currency_id: "BRL",
      })),
      payer: { email, name: primeiro, surname: resto.join(" "), identification: { type: "CPF", number: cpf } },
      external_reference: ped.id,
      notification_url: aviso,
      statement_descriptor: "AULAOPILATES",
      payment_methods: {
        excluded_payment_types: [{ id: "ticket" }, { id: "atm" }, { id: "bank_transfer" }, { id: "debit_card" }, { id: "prepaid_card" }],
        installments: MAX_PARCELAS,
      },
      back_urls: site ? {
        success: `${site}/ingresso.html?pedido=${ped.id}&t=${ped.token_acesso}`,
        pending: `${site}/ingresso.html?pedido=${ped.id}&t=${ped.token_acesso}`,
        failure: `${site}/?pagamento=falhou#ingressos`,
      } : undefined,
      auto_return: site ? "approved" : undefined,
      expires: true,
      expiration_date_to: new Date(Date.now() + 60 * 60 * 1000).toISOString().replace("Z", "-00:00"),
    });
    await sb.from("pedidos").update({ mp_preference_id: pref.id }).eq("id", ped.id);
    return json({ ...base, cartaoUrl: pref.init_point });
  } catch (e) {
    console.error(e);
    if (pedidoCriado) await db().from("pedidos").update({ status: "cancelado" }).eq("id", pedidoCriado).is("mp_payment_id", null).is("mp_preference_id", null);
    return json({ erro: "Não foi possível gerar o pagamento agora. Tente de novo em instantes." + ajuda }, 500);
  }
});
