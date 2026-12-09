-- Aulão Pilates - Versão Verão: estrutura de venda de ingressos e stands
-- Todas as tabelas ficam fechadas para o navegador (RLS sem políticas).
-- Quem lê e grava são as Edge Functions, com a service role.

create extension if not exists pgcrypto with schema extensions;

-- Lotes à venda (participante e expositor). Preço em centavos.
create table if not exists public.lotes (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in ('participante','visitante','expositor')),
  nome          text not null,
  preco_centavos integer not null check (preco_centavos > 0),
  quantidade    integer not null check (quantidade > 0),
  ativo         boolean not null default true,
  inicio_vendas timestamptz,
  fim_vendas    timestamptz,
  criado_em     timestamptz not null default now()
);

-- Pedidos. O CPF/CNPJ NÃO é guardado aqui: vai direto para o Asaas.
create table if not exists public.pedidos (
  id               uuid primary key default gen_random_uuid(),
  token_acesso     uuid not null default gen_random_uuid(),
  lote_id          uuid not null references public.lotes(id),
  tipo             text not null check (tipo in ('participante','visitante','expositor')),
  quantidade       integer not null check (quantidade between 1 and 4),
  valor_centavos   integer not null,
  metodo           text not null check (metodo in ('pix','cartao')),
  status           text not null default 'pendente' check (status in ('pendente','pago','cancelado','reembolsado')),
  nome             text not null,
  email            text not null,
  whatsapp         text not null,
  marca            text,
  instagram        text,
  segmento         text,
  aceite_dados_imagem boolean not null,
  aceite_em        timestamptz not null default now(),
  asaas_customer_id text,
  asaas_payment_id  text unique,
  criado_em        timestamptz not null default now(),
  pago_em          timestamptz
);
create index if not exists pedidos_status_idx on public.pedidos(status, criado_em);
create index if not exists pedidos_lote_idx on public.pedidos(lote_id);

-- Um ingresso por pessoa/stand, cada um com seu QR code (o código).
create table if not exists public.ingressos (
  id         uuid primary key default gen_random_uuid(),
  pedido_id  uuid not null references public.pedidos(id) on delete cascade,
  codigo     text not null unique,
  tipo       text not null,
  titular    text not null,
  usado_em   timestamptz,
  criado_em  timestamptz not null default now()
);
create index if not exists ingressos_pedido_idx on public.ingressos(pedido_id);

-- Interesses: lista de espera de participantes, reservas de stand e apoiadores (sem pagamento).
create table if not exists public.interesses (
  id         uuid primary key default gen_random_uuid(),
  tipo       text not null check (tipo in ('participante','visitante','expositor','apoiador')),
  marca      text,
  instagram  text,
  segmento   text,
  nome       text not null,
  whatsapp   text not null,
  forma      text,
  criado_em  timestamptz not null default now()
);

alter table public.lotes            enable row level security;
alter table public.pedidos          enable row level security;
alter table public.ingressos        enable row level security;
alter table public.interesses        enable row level security;

-- Vagas: pagos + pendentes dos últimos 30 minutos contam como ocupados.
create or replace function public.vagas_restantes(p_lote uuid)
returns integer language sql stable security definer set search_path = public as $$
  select l.quantidade - coalesce((
    select sum(p.quantidade) from pedidos p
    where p.lote_id = l.id
      and (p.status = 'pago' or (p.status = 'pendente' and p.criado_em > now() - interval '30 minutes'))
  ), 0)::int
  from lotes l where l.id = p_lote;
$$;
revoke all on function public.vagas_restantes(uuid) from public, anon, authenticated;
grant execute on function public.vagas_restantes(uuid) to service_role;

-- Gera os ingressos de um pedido pago (idempotente: só gera se ainda não existem).
create or replace function public.gerar_ingressos(p_pedido uuid)
returns setof public.ingressos language plpgsql security definer set search_path = public, extensions as $$
declare v_ped pedidos; i int; j int; v_cod text;
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- sem I, L, O, 0 e 1 para não confundir
begin
  select * into v_ped from pedidos where id = p_pedido for update;
  if v_ped.status <> 'pago' then return; end if;
  if exists (select 1 from ingressos where pedido_id = p_pedido) then
    return query select * from ingressos where pedido_id = p_pedido order by criado_em; return;
  end if;
  for i in 1..v_ped.quantidade loop
    loop
      v_cod := 'AP-';
      for j in 1..6 loop
        v_cod := v_cod || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % length(alfabeto)), 1);
      end loop;
      exit when not exists (select 1 from ingressos where codigo = v_cod);
    end loop;
    insert into ingressos(pedido_id, codigo, tipo, titular)
    values (p_pedido, v_cod, v_ped.tipo, coalesce(v_ped.marca, v_ped.nome));
  end loop;
  return query select * from ingressos where pedido_id = p_pedido order by criado_em;
end; $$;
revoke all on function public.gerar_ingressos(uuid) from public, anon, authenticated;
grant execute on function public.gerar_ingressos(uuid) to service_role;

-- Resumo para acompanhar as vendas (consultar no SQL Editor do Supabase).
create or replace view public.resumo_vendas with (security_invoker = true) as
select l.nome as lote, l.tipo, l.quantidade as total,
  coalesce(sum(p.quantidade) filter (where p.status = 'pago'), 0) as vendidos,
  (coalesce(sum(p.valor_centavos) filter (where p.status = 'pago'), 0) / 100.0)::numeric(12,2) as receita_reais,
  (select count(*) from ingressos ig join pedidos pp on pp.id = ig.pedido_id where pp.lote_id = l.id and ig.usado_em is not null) as entradas
from lotes l left join pedidos p on p.lote_id = l.id
group by l.id order by l.tipo, l.nome;
revoke all on public.resumo_vendas from anon, authenticated;

-- Lotes iniciais: participante R$ 50 (100 vagas), visitante R$ 15 (só acesso, 200 provisório) e stand R$ 150 (15 stands).
insert into public.lotes (tipo, nome, preco_centavos, quantidade, ativo)
values ('expositor', 'Stand de expositor', 15000, 15, true),
       ('participante', 'Lote 1', 5000, 100, true),
       ('visitante', 'Acesso visitante', 1500, 200, true);
