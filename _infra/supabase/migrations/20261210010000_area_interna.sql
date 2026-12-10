-- Área interna da equipe: acessos (admin e recepção), login por código no e-mail, sessões,
-- registro de entradas, prêmios e sorteios. Tudo fechado por RLS; só a função "equipe" (service role) acessa.

create table if not exists public.equipe (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  email      text not null unique check (email = lower(email)),
  papel      text not null check (papel in ('admin','recepcao')),
  ativo      boolean not null default true,
  criado_por uuid references public.equipe(id),
  criado_em  timestamptz not null default now()
);

create table if not exists public.equipe_codigos (
  id         uuid primary key default gen_random_uuid(),
  equipe_id  uuid not null references public.equipe(id) on delete cascade,
  codigo_hash text not null,
  expira_em  timestamptz not null,
  tentativas integer not null default 0,
  usado_em   timestamptz,
  criado_em  timestamptz not null default now()
);
create index if not exists equipe_codigos_idx on public.equipe_codigos(equipe_id, criado_em desc);

create table if not exists public.equipe_sessoes (
  id         uuid primary key default gen_random_uuid(),
  equipe_id  uuid not null references public.equipe(id) on delete cascade,
  token_hash text not null unique,
  expira_em  timestamptz not null,
  criado_em  timestamptz not null default now(),
  ultimo_uso timestamptz
);

create table if not exists public.premios (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  descricao   text,
  patrocinador text,
  quantidade  integer not null default 1 check (quantidade between 1 and 100),
  criado_por  uuid references public.equipe(id),
  criado_em   timestamptz not null default now()
);

create table if not exists public.sorteios (
  id          uuid primary key default gen_random_uuid(),
  premio_id   uuid not null references public.premios(id) on delete cascade,
  ingresso_id uuid not null references public.ingressos(id) on delete cascade,
  codigo      text not null,
  titular     text not null,
  status      text not null default 'valido' check (status in ('valido','cancelado')),
  motivo      text,
  sorteado_por uuid references public.equipe(id),
  sorteado_em timestamptz not null default now()
);
create index if not exists sorteios_premio_idx on public.sorteios(premio_id);

create table if not exists public.equipe_log (
  id        bigint generated always as identity primary key,
  equipe_id uuid references public.equipe(id),
  acao      text not null,
  detalhe   jsonb,
  em        timestamptz not null default now()
);

alter table public.ingressos
  add column if not exists entrada_por  uuid references public.equipe(id),
  add column if not exists entrada_modo text check (entrada_modo in ('qr','manual','offline'));

alter table public.equipe          enable row level security;
alter table public.equipe_codigos  enable row level security;
alter table public.equipe_sessoes  enable row level security;
alter table public.premios         enable row level security;
alter table public.sorteios        enable row level security;
alter table public.equipe_log      enable row level security;

-- Sorteio: escolhe um ingresso de PARTICIPANTE pago, ao acaso (aleatório criptográfico),
-- opcionalmente só entre quem já entrou, sem repetir ganhador (a não ser que permitido).
create or replace function public.sortear_premio(p_premio uuid, p_por uuid, p_presentes boolean, p_repetir boolean)
returns public.sorteios language plpgsql security definer set search_path = public, extensions as $$
declare v_pr premios; v_feitos int; v_total int; v_ing record; v_s sorteios; v_n int;
begin
  select * into v_pr from premios where id = p_premio for update;
  if not found then raise exception 'premio_inexistente'; end if;
  select count(*) into v_feitos from sorteios where premio_id = p_premio and status = 'valido';
  if v_feitos >= v_pr.quantidade then raise exception 'premio_esgotado'; end if;

  create temporary table if not exists _cand(id uuid, codigo text, titular text) on commit drop;
  truncate _cand;
  insert into _cand
  select i.id, i.codigo, i.titular from ingressos i join pedidos p on p.id = i.pedido_id
  where p.status = 'pago' and i.tipo = 'participante'
    and (not p_presentes or i.usado_em is not null)
    and (p_repetir or not exists (select 1 from sorteios s where s.ingresso_id = i.id and s.status = 'valido'))
    and not exists (select 1 from sorteios s where s.ingresso_id = i.id and s.premio_id = p_premio and s.status = 'valido');
  select count(*) into v_total from _cand;
  if v_total = 0 then raise exception 'sem_candidatos'; end if;

  v_n := (('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % v_total)::int;
  select * into v_ing from _cand order by id offset v_n limit 1;
  insert into sorteios(premio_id, ingresso_id, codigo, titular, sorteado_por)
  values (p_premio, v_ing.id, v_ing.codigo, v_ing.titular, p_por) returning * into v_s;
  return v_s;
end; $$;
revoke all on function public.sortear_premio(uuid, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.sortear_premio(uuid, uuid, boolean, boolean) to service_role;

-- Acesso inicial: Yasmin como administradora.
insert into public.equipe (nome, email, papel) values ('Yasmin Menezes', 'y.menezessilva@gmail.com', 'admin')
on conflict (email) do nothing;
