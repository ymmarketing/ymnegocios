# Aulão de Pilates · Edição Verão: site de vendas

Site do evento com carrinho (participante R$ 59,90 e visitante R$ 15 na mesma compra, até 5 de cada), pagamento por Pix ou cartão no **Mercado Pago (conta da Nayara, só do evento)**, um ingresso com QR code por pessoa, enviado por e-mail (Resend), e check-in na entrada.

## Regra de segurança (inegociável)
A conta do Mercado Pago é da Nayara. O sistema da YM só **cria cobranças e lê pagamentos**. O código (`_shared/comum.ts`, função `mp`) tem uma lista fechada de 4 chamadas permitidas:
`POST /v1/payments` (só Pix), `POST /checkout/preferences`, `GET /v1/payments/{id}` e `GET /v1/payments/search`.
Reembolso, transferência, payout, saldo e dados da conta são recusados antes de sair do servidor. Reembolsos e saques: só a Nayara, no app do Mercado Pago.
O token fica só como segredo do Supabase (nunca no site, nunca no chat). Ela pode trocar ou revogar o token quando quiser.

## Funções
| Função | O que faz |
|---|---|
| `criar-pedido` | Valida carrinho, dados, termos e aceite de imagem; cria o pedido e o Pix (QR + copia e cola, 30 min) ou a página de cartão (até 12x) |
| `webhook-mercadopago` | Recebe o aviso, confere a assinatura (x-signature), relê o pagamento na API, confere o valor, gera os ingressos e envia o e-mail |
| `status-pedido` | Tela do Pix e página do ingresso consultam aqui; plano B: confere direto no Mercado Pago se o aviso atrasar |
| `reenviar-ingresso` | Botão "Reenviar para o meu e-mail" (1 a cada 3 min, máx. 5) |
| `validar-ingresso` | Check-in com PIN da equipe |
| `registrar-interesse` | Lista de espera enquanto as vendas estão fechadas |

## Para abrir as vendas
1. **Nayara** cria a conta Mercado Pago do evento (com verificação em duas etapas) e, em mercadopago.com.br/developers → Suas integrações → Criar aplicação ("Pagamentos online", "Checkout Pro" + "Checkout API"). Não ativar Payouts/Money Out.
2. Na aplicação: **Webhooks** → URL `https://vddoeczjnvihxgjrbvtf.supabase.co/functions/v1/webhook-mercadopago`, evento **Pagamentos**. Copiar a **assinatura secreta**.
3. Segredos no Supabase (Edge Functions → Secrets), digitados por quem tem o acesso, nunca enviados por chat:
   `MP_ACCESS_TOKEN` (credencial de produção da aplicação), `MP_WEBHOOK_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM` (ex.: `Aulão de Pilates <ingressos@ymnegocios.com.br>`), `SUPORTE_WHATSAPP` (5531…), `SITE_URL=https://aulaopilatesverao.ymnegocios.com.br`, `CHECKIN_PIN`.
4. Em `config.js`: `suporteWhatsApp` e `vendasAbertas: true`. Publicar.
5. Teste real de valor baixo (1 visitante, R$ 15, Pix) → ingresso na tela e no e-mail → reembolsar pelo app do Mercado Pago.

## Acompanhar as vendas
No SQL Editor do Supabase: `select * from resumo_vendas;` mostra vendidos, receita e entradas por lote. `select * from pedidos_painel;` lista os pedidos (status, itens, e-mail enviado, aceite de imagem).

## Métricas registradas
Ferramenta: Vercel Web Analytics, sem cookies. Painel: Vercel → projeto → Analytics.

- Visitas, páginas vistas, origem (Instagram, WhatsApp, Google), aparelho e país/estado/cidade.
- Eventos: `clique` (origem do botão), `espera_iniciada` e `espera_registrada` (tipo), `checkout_iniciado` (tipo), `pagamento_cartao` (tipo), `compra_confirmada` (tipo e quantidade), `apoio_enviado` (forma), `ingresso_aberto` (tipo).
- Nenhum evento leva nome, e-mail, telefone ou CPF. A página de check-in não é medida.
- No plano Hobby da Vercel aparecem as visitas; os eventos personalizados só aparecem no plano Pro.

## Dados pessoais (LGPD)
- O CPF vai direto para o Mercado Pago e não fica no banco do site.
- O aceite dos termos e a autorização de imagem ficam gravados no pedido (`aceite_termos`, `aceite_imagem`, `versao_termos`).
- Todas as tabelas estão fechadas para o navegador; só as funções do servidor leem e gravam.
- O cadastro pede aceite de uso dos dados e de imagem.

## Abrir as vendas
1. Seguir "Para abrir as vendas" acima.
2. Avisar a lista de espera: `select tipo, nome, whatsapp, marca from interesses order by criado_em;`
