-- LB CRM — AGENDA DE ATENDIMENTOS + CORRIDA DE AGENDAMENTOS
--
-- RODE PRIMEIRO `ensaio-agenda.sql`. Só rode este com "FALHAS: 0".
--
-- 100% ADITIVA: uma tabela nova (agendamentos). Não altera negócios, vendas,
-- ranking, metas nem o Índice de Performance. Só LÊ leads, vendedores e profiles.
-- O navegador só LÊ (escopo por consultor/equipe); escrever passa pelas funções,
-- que conferem quem pede e não deixam marcar comparecimento antes da hora.
-- É um único bloco: ou aplica tudo, ou não aplica nada.

do $lb$
begin
  execute $q$
    create table if not exists public.agendamentos (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      lead_id uuid not null references public.leads(id) on delete cascade,
      vendedor_id uuid not null,
      inicio timestamptz not null,
      tipo text not null default 'presencial' check (tipo in ('presencial', 'online', 'ligacao', 'visita')),
      obs text,
      status text not null default 'agendado' check (status in ('agendado', 'compareceu', 'nao_compareceu', 'remarcado', 'cancelado')),
      resultado_obs text,
      resultado_em timestamptz,
      resultado_por uuid,
      resultado_por_nome text,
      remarcado_de uuid references public.agendamentos(id) on delete set null,
      criado_por uuid,
      criado_por_nome text,
      criado_em timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists agendamentos_org_inicio on public.agendamentos (org_id, inicio)';
  execute 'create index if not exists agendamentos_vend_status on public.agendamentos (vendedor_id, status)';
  execute 'create index if not exists agendamentos_lead on public.agendamentos (lead_id)';
  execute 'alter table public.agendamentos enable row level security';
  execute 'drop policy if exists agendamentos_ler on public.agendamentos';
  execute $q$
    create policy agendamentos_ler on public.agendamentos for select to authenticated
      using (org_id = public.current_org_id() and public.pode_ver_vendedor(vendedor_id))
  $q$;
  execute 'revoke insert, update, delete on public.agendamentos from anon, authenticated';

  -- quem sou eu (nome para o histórico)
  execute $q$
    create or replace function public.lb_agenda_meu_nome()
    returns text language sql stable security definer set search_path = public as $fn$
      select coalesce(nullif(trim(nome), ''), email) from public.profiles where id = auth.uid()
    $fn$
  $q$;

  -- 1) Agendar ---------------------------------------------------------------
  execute $q$
    create or replace function public.lb_agenda_criar(p_lead uuid, p_inicio timestamptz, p_tipo text, p_obs text default null)
    returns uuid language plpgsql security definer set search_path = public as $fn$
    declare l record; v_aberto timestamptz; v_id uuid; v_admin boolean := public.tem_cargo('admin');
    begin
      select id, org_id, vendedor_id into l from public.leads where id = p_lead;
      if not found or l.org_id is distinct from public.current_org_id() or not public.pode_ver_vendedor(l.vendedor_id) then
        raise exception 'Sem permissão para este cliente.';
      end if;
      if l.vendedor_id is null then raise exception 'Este negócio está sem consultor. Atribua um consultor antes de agendar.'; end if;
      if p_inicio is null then raise exception 'Informe o dia e o horário.'; end if;
      if not v_admin and p_inicio < now() - interval '30 minutes' then
        raise exception 'Não dá para agendar no passado. Só o administrador registra agendamento antigo.';
      end if;
      if p_inicio > now() + interval '120 days' then raise exception 'Agende no máximo 120 dias à frente.'; end if;
      select min(inicio) into v_aberto from public.agendamentos
       where lead_id = p_lead and status = 'agendado';
      if v_aberto is not null then
        raise exception 'Este cliente já tem agendamento em %. Registre o resultado ou remarque por lá.',
          to_char(v_aberto at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');
      end if;
      insert into public.agendamentos (org_id, lead_id, vendedor_id, inicio, tipo, obs, criado_por, criado_por_nome)
      values (l.org_id, p_lead, l.vendedor_id, p_inicio, coalesce(p_tipo, 'presencial'), nullif(trim(p_obs), ''), auth.uid(), public.lb_agenda_meu_nome())
      returning id into v_id;
      return v_id;
    end
    $fn$
  $q$;

  -- 2) Resultado (compareceu, faltou, remarcou, cancelou) --------------------
  execute $q$
    create or replace function public.lb_agenda_resultado(p_id uuid, p_status text, p_obs text, p_nova timestamptz default null)
    returns uuid language plpgsql security definer set search_path = public as $fn$
    declare a record; v_admin boolean := public.tem_cargo('admin'); v_novo uuid;
    begin
      select * into a from public.agendamentos where id = p_id;
      if not found or a.org_id is distinct from public.current_org_id() or not public.pode_ver_vendedor(a.vendedor_id) then
        raise exception 'Sem permissão para este agendamento.';
      end if;
      if p_status not in ('compareceu', 'nao_compareceu', 'remarcado', 'cancelado') then raise exception 'Resultado inválido.'; end if;
      if a.status <> 'agendado' and not v_admin then
        raise exception 'O resultado já foi registrado. Só o administrador corrige.';
      end if;
      if a.status = 'remarcado' then raise exception 'Este agendamento já foi remarcado; registre no novo.'; end if;
      if length(trim(coalesce(p_obs, ''))) < 10 then
        raise exception 'Escreva o que o cliente falou (pelo menos 10 letras).';
      end if;
      if p_status in ('compareceu', 'nao_compareceu') and a.inicio > now() then
        raise exception 'Ainda não chegou o horário do agendamento.';
      end if;
      if p_status = 'remarcado' then
        if p_nova is null or p_nova < now() then raise exception 'Informe a nova data, a partir de agora.'; end if;
        if p_nova > now() + interval '120 days' then raise exception 'Agende no máximo 120 dias à frente.'; end if;
        insert into public.agendamentos (org_id, lead_id, vendedor_id, inicio, tipo, obs, remarcado_de, criado_por, criado_por_nome)
        values (a.org_id, a.lead_id, a.vendedor_id, p_nova, a.tipo, a.obs, a.id, auth.uid(), public.lb_agenda_meu_nome())
        returning id into v_novo;
      end if;
      update public.agendamentos
         set status = p_status, resultado_obs = trim(p_obs), resultado_em = now(),
             resultado_por = auth.uid(), resultado_por_nome = public.lb_agenda_meu_nome()
       where id = p_id;
      return v_novo;
    end
    $fn$
  $q$;

  -- 3) Lista: período escolhido + tudo que ainda espera resultado -------------
  execute $q$
    create or replace function public.lb_agenda_lista(p_ini timestamptz, p_fim timestamptz)
    returns table (id uuid, lead_id uuid, nome text, telefone text, etapa text, vendedor_id uuid, vendedor_nome text,
                   inicio timestamptz, tipo text, obs text, status text, resultado_obs text, resultado_em timestamptz,
                   resultado_por_nome text, remarcado_de uuid, criado_por_nome text, criado_em timestamptz)
    language sql stable security definer set search_path = public as $fn$
      select a.id, a.lead_id, l.nome, l.telefone, l.status, a.vendedor_id, v.nome, a.inicio, a.tipo, a.obs, a.status,
             a.resultado_obs, a.resultado_em, a.resultado_por_nome, a.remarcado_de, a.criado_por_nome, a.criado_em
        from public.agendamentos a
        join public.leads l on l.id = a.lead_id
        left join public.vendedores v on v.id = a.vendedor_id
       where a.org_id = public.current_org_id() and public.pode_ver_vendedor(a.vendedor_id)
         and ((a.inicio >= p_ini and a.inicio < p_fim) or a.status = 'agendado')
       order by a.inicio
       limit 2000
    $fn$
  $q$;

  -- 4) Corrida: só números, para a equipe inteira (como o ranking) ------------
  execute $q$
    create or replace function public.lb_agenda_corrida(p_ini timestamptz, p_fim timestamptz)
    returns table (vendedor_id uuid, nome text, marcados int, compareceu int, faltou int, remarcados int, cancelados int, pendentes int)
    language sql stable security definer set search_path = public as $fn$
      select a.vendedor_id, coalesce(v.nome, '—'),
             count(*)::int,
             count(*) filter (where a.status = 'compareceu')::int,
             count(*) filter (where a.status = 'nao_compareceu')::int,
             count(*) filter (where a.status = 'remarcado')::int,
             count(*) filter (where a.status = 'cancelado')::int,
             count(*) filter (where a.status = 'agendado' and a.inicio < now())::int
        from public.agendamentos a
        left join public.vendedores v on v.id = a.vendedor_id
       where a.org_id = public.current_org_id() and a.inicio >= p_ini and a.inicio < p_fim
       group by a.vendedor_id, v.nome
    $fn$
  $q$;

  execute 'revoke all on function public.lb_agenda_meu_nome() from public, anon';
  execute 'revoke all on function public.lb_agenda_criar(uuid, timestamptz, text, text) from public, anon';
  execute 'revoke all on function public.lb_agenda_resultado(uuid, text, text, timestamptz) from public, anon';
  execute 'revoke all on function public.lb_agenda_lista(timestamptz, timestamptz) from public, anon';
  execute 'revoke all on function public.lb_agenda_corrida(timestamptz, timestamptz) from public, anon';
  execute 'grant execute on function public.lb_agenda_criar(uuid, timestamptz, text, text), public.lb_agenda_resultado(uuid, text, text, timestamptz), public.lb_agenda_lista(timestamptz, timestamptz), public.lb_agenda_corrida(timestamptz, timestamptz) to authenticated';

  --@@FIM_MIGRACAO@@
end
$lb$;

select 'Agenda aplicada' as resultado, (select count(*) from public.agendamentos) as agendamentos;
