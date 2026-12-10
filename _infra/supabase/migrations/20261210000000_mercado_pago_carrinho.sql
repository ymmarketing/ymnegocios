-- Aulão de Pilates - Edição Verão: troca do Asaas pelo Mercado Pago, carrinho e aceite de imagem.
-- Um pedido pode ter participantes e visitantes juntos (pedido_itens).

alter table public.pedidos alter column lote_id drop not null;
alter table public.pedidos drop constraint if exists pedidos_tipo_check;
alter table public.pedidos add constraint pedidos_tipo_check check (tipo in ('participante','visitante','expositor','carrinho'));
alter table public.pedidos drop constraint if exists pedidos_quantidade_check;
alter table public.pedidos add constraint pedidos_quantidade_check check (quantidade between 1 and 10);

alter table public.pedidos
  add column if not exists aceite_termos      boolean not null default false,
  add column if not exists aceite_imagem      boolean not null default false,
  add column if not exists versao_termos      text,
  add column if not exists mp_payment_id      text unique,
  add column if not exists mp_preference_id   text,
  add column if not exists mp_status          text,
  add column if not exists email_enviado_em   timestamptz,
  add column if not exists emails_enviados    integer not null default 0;

create table if not exists public.pedido_itens (
  id             uuid primary key default gen_random_uuid(),
  pedido_id      uuid not null references public.pedidos(id) on delete cascade,
  lote_id        uuid not null references public.lotes(id),
  tipo           text not null check (tipo in ('participante','visitante')),
  quantidade     integer not null check (quantidade between 1 and 5),
  preco_centavos integer not null
);
create index if not exists pedido_itens_pedido_idx on public.pedido_itens(pedido_id);
create index if not exists pedido_itens_lote_idx on public.pedido_itens(lote_id);
alter table public.pedido_itens enable row level security;

-- Vagas: pagos + pendentes dos últimos 30 minutos (pedidos antigos sem itens continuam contando pelo lote_id).
create or replace function public.vagas_restantes(p_lote uuid)
returns integer language sql stable security definer set search_path = public as $$
  select l.quantidade - coalesce((
    select sum(x.qtd) from (
      select i.quantidade as qtd, p.status, p.criado_em
        from pedido_itens i join pedidos p on p.id = i.pedido_id where i.lote_id = l.id
      union all
      select p.quantidade, p.status, p.criado_em
        from pedidos p where p.lote_id = l.id and not exists (select 1 from pedido_itens i where i.pedido_id = p.id)
    ) x
    where x.status = 'pago' or (x.status = 'pendente' and x.criado_em > now() - interval '30 minutes')
  ), 0)::int
  from lotes l where l.id = p_lote;
$$;
revoke all on function public.vagas_restantes(uuid) from public, anon, authenticated;
grant execute on function public.vagas_restantes(uuid) to service_role;

-- Gera um ingresso por pessoa (idempotente). Participantes primeiro.
create or replace function public.gerar_ingressos(p_pedido uuid)
returns setof public.ingressos language plpgsql security definer set search_path = public, extensions as $$
declare v_ped pedidos; v_it record; i int; j int; v_cod text;
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- sem I, L, O, 0 e 1 para não confundir
begin
  select * into v_ped from pedidos where id = p_pedido for update;
  if v_ped.status <> 'pago' then return; end if;
  if exists (select 1 from ingressos where pedido_id = p_pedido) then
    return query select * from ingressos where pedido_id = p_pedido order by criado_em, codigo; return;
  end if;
  for v_it in
    select tipo, quantidade from pedido_itens where pedido_id = p_pedido
    union all
    select v_ped.tipo, v_ped.quantidade where not exists (select 1 from pedido_itens where pedido_id = p_pedido)
    order by 1
  loop
    for i in 1..v_it.quantidade loop
      loop
        v_cod := 'AP-';
        for j in 1..6 loop
          v_cod := v_cod || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % length(alfabeto)), 1);
        end loop;
        exit when not exists (select 1 from ingressos where codigo = v_cod);
      end loop;
      insert into ingressos(pedido_id, codigo, tipo, titular, criado_em)
      values (p_pedido, v_cod, v_it.tipo, coalesce(v_ped.marca, v_ped.nome), clock_timestamp());
    end loop;
  end loop;
  return query select * from ingressos where pedido_id = p_pedido order by criado_em, codigo;
end; $$;
revoke all on function public.gerar_ingressos(uuid) from public, anon, authenticated;
grant execute on function public.gerar_ingressos(uuid) to service_role;

-- Resumo de vendas por lote, contando os itens do carrinho.
create or replace view public.resumo_vendas with (security_invoker = true) as
select l.nome as lote, l.tipo, l.quantidade as total,
  coalesce(sum(i.quantidade) filter (where p.status = 'pago'), 0) as vendidos,
  (coalesce(sum(i.quantidade * i.preco_centavos) filter (where p.status = 'pago'), 0) / 100.0)::numeric(12,2) as receita_reais,
  (select count(*) from ingressos ig join pedidos pp on pp.id = ig.pedido_id
     where pp.status = 'pago' and ig.tipo = l.tipo and ig.usado_em is not null) as entradas
from lotes l
left join pedido_itens i on i.lote_id = l.id
left join pedidos p on p.id = i.pedido_id
group by l.id order by l.tipo, l.nome;
revoke all on public.resumo_vendas from anon, authenticated;

-- Painel rápido dos pedidos (sem CPF, que não é guardado).
create or replace view public.pedidos_painel with (security_invoker = true) as
select p.criado_em, p.status, p.metodo, (p.valor_centavos / 100.0)::numeric(12,2) as valor,
  p.nome, p.email, p.whatsapp,
  (select string_agg(i.quantidade || 'x ' || i.tipo, ' + ' order by i.tipo) from pedido_itens i where i.pedido_id = p.id) as itens,
  p.mp_payment_id, p.mp_status, p.pago_em, p.email_enviado_em, p.aceite_imagem, p.id
from pedidos p order by p.criado_em desc;
revoke all on public.pedidos_painel from anon, authenticated;
