# Aulão de Pilates · Edição Verão: site de vendas

Site do evento com venda de ingressos (participante R$ 50, 100 vagas; visitante R$ 15, só acesso) e de stands (R$ 150, 15 stands), pagamento por Pix ou cartão no Asaas, ingresso com QR code por e-mail e check-in na entrada.

## O que tem aqui

| Parte | Arquivo | O que faz |
| --- | --- | --- |
| Site | `public/index.html` | Página do evento e compra em 3 passos (cadastro, pagamento, ingresso) |
| Ingresso | `public/ingresso.html` | Mostra os QR codes do pedido (link que vai no e-mail) |
| Check-in | `public/checkin.html` | Equipe lê o QR code com a câmera ou digita o código. Protegido por PIN |
| Configuração | `public/config.js` | URL e chave pública do Supabase, preços exibidos |
| Banco | `supabase/migrations/…sql` | Lotes, pedidos, ingressos, interesses de apoio, vagas e resumo de vendas |
| Pagamento | `supabase/functions/criar-pedido` | Cria o pedido e a cobrança no Asaas (Pix ou cartão) |
| Confirmação | `supabase/functions/webhook-asaas` | Recebe o aviso do Asaas, gera os ingressos e envia o e-mail |
| Consulta | `supabase/functions/status-pedido` | O site confere se o Pix caiu |
| Entrada | `supabase/functions/validar-ingresso` | Valida e dá baixa no QR code |
| Interesses | `supabase/functions/registrar-interesse` | Lista de espera, reserva de stand e apoiadores enquanto as vendas não abrem |

Sem `supabaseUrl` no `config.js`, o site roda em **modo demonstração**. Com `vendasAbertas: false`, os botões abrem a lista de espera (salva no banco, tabela `interesses`).

## Situação atual

- Supabase `aulao-pilates-verao` (São Paulo) criado, com banco e funções publicados.
- Site publicado na Vercel (projeto `aulao-pilates-verao`), vendas em lista de espera.
- Falta: conta Asaas da Nayara, segredos das funções e `vendasAbertas: true`.
- Visitante: 200 acessos provisórios (ajustar no banco quando souber a capacidade).

## Passo a passo

### 1. Supabase
1. Criar o projeto (região São Paulo).
2. SQL Editor → colar e rodar o arquivo de `supabase/migrations`.
3. Ajustar os lotes com os valores decididos, por exemplo:
   ```sql
   update lotes set preco_centavos = 5000, quantidade = 120, ativo = true where tipo = 'participante';
   update lotes set quantidade = 12 where tipo = 'expositor';
   ```

### 2. Asaas (conta da Nayara)
1. Começar no **sandbox** (`https://api-sandbox.asaas.com/v3`) para testar.
2. Integrações → gerar a chave de API.
3. Integrações → Webhooks → URL `https://SEU-PROJETO.supabase.co/functions/v1/webhook-asaas`, com um token de autenticação à sua escolha. Eventos: `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED`, `PAYMENT_REFUNDED`, `PAYMENT_OVERDUE`, `PAYMENT_DELETED`.
4. Minha conta → informações → cadastrar o domínio do site (o retorno do cartão só funciona com domínio cadastrado).

Taxas do Asaas na tabela padrão: Pix R$ 1,99 por cobrança recebida (R$ 0,99 nos 3 primeiros meses) e cartão à vista 2,99% + R$ 0,49. Confirmar na conta dela.

### 3. Segredos e funções
```bash
supabase link --project-ref SEU-PROJETO
supabase secrets set ASAAS_API_KEY=... ASAAS_BASE_URL=https://api-sandbox.asaas.com/v3 \
  ASAAS_WEBHOOK_TOKEN=... SITE_URL=https://seudominio.com.br CHECKIN_PIN=... \
  RESEND_API_KEY=... EMAIL_FROM="Aulão Pilates <ingressos@seudominio.com.br>"
supabase functions deploy criar-pedido status-pedido validar-ingresso registrar-interesse
supabase functions deploy webhook-asaas --no-verify-jwt
```
Sem `RESEND_API_KEY`, a compra funciona e o ingresso aparece na tela, mas o e-mail não sai.

### 4. Vercel
1. Novo projeto com a pasta `public` como raiz (site estático).
2. Preencher `public/config.js` com a URL e a chave **anon** do Supabase e o preço do participante.
3. **Métricas:** Vercel → projeto → Analytics → Enable, e fazer um novo deploy (a ativação só vale no deploy seguinte). O script já está no site e não usa cookies.
4. Abrir o site publicado, navegar e conferir as visitas em Vercel → projeto → Analytics.

### 5. Teste completo antes de divulgar
1. No sandbox: comprar com Pix e confirmar o pagamento pelo painel do Asaas → o ingresso tem que aparecer na tela e no e-mail.
2. Comprar com cartão de teste → voltar para `ingresso.html` com o QR code.
3. Abrir `/checkin.html` no celular, digitar o PIN e ler o QR code: a primeira leitura libera, a segunda avisa que já foi usado.
4. Trocar `ASAAS_BASE_URL` para `https://api.asaas.com/v3` e a chave de produção. Repetir uma compra real de valor baixo.

## Acompanhar as vendas
No SQL Editor do Supabase: `select * from resumo_vendas;` mostra vendidos, receita e entradas por lote.

## Métricas registradas
Ferramenta: Vercel Web Analytics, sem cookies. Painel: Vercel → projeto → Analytics.

- Visitas, páginas vistas, origem (Instagram, WhatsApp, Google), aparelho e país/estado/cidade.
- Eventos: `clique` (origem do botão), `espera_iniciada` e `espera_registrada` (tipo), `checkout_iniciado` (tipo), `pagamento_cartao` (tipo), `compra_confirmada` (tipo e quantidade), `apoio_enviado` (forma), `ingresso_aberto` (tipo).
- Nenhum evento leva nome, e-mail, telefone ou CPF. A página de check-in não é medida.
- No plano Hobby da Vercel aparecem as visitas; os eventos personalizados só aparecem no plano Pro.

## Dados pessoais (LGPD)
- O CPF/CNPJ vai direto para o Asaas e não fica no banco do site.
- Todas as tabelas estão fechadas para o navegador; só as funções do servidor leem e gravam.
- O cadastro pede aceite de uso dos dados e de imagem.

## Abrir as vendas
1. Configurar o Asaas (passo 2) e os segredos (passo 3).
2. Em `config.js`, trocar `vendasAbertas` para `true` e publicar.
3. Avisar a lista de espera: `select tipo, nome, whatsapp, marca from interesses order by criado_em;`
