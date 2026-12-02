-- LB CRM — ENSAIO DA AGENDA (NÃO ALTERA NADA)
-- Aplica, simula admin, consultor e outro consultor, e DESFAZ TUDO.
-- Termina com um ERRO proposital "ENSAIO CONCLUIDO".

do $lb$
declare
  v_org uuid; v_a uuid; v_c uuid; v_vend uuid; v_o uuid; v_l1 uuid; v_l2 uuid; v_lo uuid; v_ls uuid; v_ag uuid; v_n bigint; v_res text;
  v_ok int := 0; v_falhas int := 0; v_sem int := 0; v_linhas text := ''; v_t record; v_fp1 text; v_fp2 text;
begin
  select md5(string_agg(x, '|' order by x)) into v_fp1 from (
    select l.id::text || l.status || coalesce(l.vendedor_id::text, '') as x from public.leads l
    union all select v.id::text || v.valor::text || coalesce(v.vendedor_id::text, '') from public.vendas v) q;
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


  -- ===================== ENSAIO (tudo abaixo é desfeito) =====================
  select p.id, coalesce(p.vendedor_id, p.id) into v_a, v_org from public.profiles p
   where p.papel = 'admin' and coalesce(p.ativo, true) order by p.criado_em limit 1;
  select p.id, p.vendedor_ref into v_c, v_vend from public.profiles p
   where p.papel = 'vendedor' and p.vendedor_ref is not null and coalesce(p.ativo, true) and coalesce(p.codigo_liberado, true)
     and coalesce(p.vendedor_id, p.id) = v_org
     and (select count(*) from public.leads l where l.vendedor_id = p.vendedor_ref) >= 2
   order by p.criado_em limit 1;
  select p.id into v_o from public.profiles p
   where p.papel = 'vendedor' and p.vendedor_ref is distinct from v_vend and p.vendedor_ref is not null and coalesce(p.ativo, true)
     and coalesce(p.codigo_liberado, true) and coalesce(p.vendedor_id, p.id) = v_org order by p.criado_em limit 1;
  select id into v_l1 from public.leads where vendedor_id = v_vend order by id limit 1;
  select id into v_l2 from public.leads where vendedor_id = v_vend and id <> v_l1 order by id limit 1;
  select id into v_lo from public.leads where org_id = v_org and vendedor_id is not null and vendedor_id <> v_vend
     and not public.pode_ver_vendedor(vendedor_id) is null order by id limit 1;
  select id into v_ls from public.leads where org_id = v_org and vendedor_id is null limit 1;
  -- um agendamento do consultor que já passou da hora
  insert into public.agendamentos (org_id, lead_id, vendedor_id, inicio, tipo)
  values (v_org, v_l1, v_vend, now() - interval '3 hours', 'presencial') returning id into v_ag;

  for v_t in select * from (values
      ('colab', 'permitido', 'agendar cliente proprio'), ('colab', 'bloqueado', 'agendar cliente de outro'),
      ('colab', 'bloqueado', 'agendar no passado'), ('admin', 'permitido', 'agendar no passado'),
      ('colab', 'bloqueado', 'agendar cliente que ja tem agendamento'), ('colab', 'bloqueado', 'agendar mais de 120 dias'),
      ('admin', 'bloqueado', 'agendar negocio sem consultor'),
      ('colab', 'permitido', 'ver o proprio agendamento'), ('outro', 'bloqueado', 'ver agendamento de outro'),
      ('admin', 'permitido', 'ver o proprio agendamento'), ('outro', 'bloqueado', 'ler a tabela direto de outro'),
      ('colab', 'bloqueado', 'gravar na tabela direto'),
      ('colab', 'permitido', 'registrar compareceu depois da hora'), ('colab', 'bloqueado', 'registrar compareceu antes da hora'),
      ('colab', 'bloqueado', 'registrar sem dizer o que o cliente falou'), ('colab', 'bloqueado', 'resultado invalido'),
      ('outro', 'bloqueado', 'registrar resultado de outro'),
      ('colab', 'bloqueado', 'corrigir resultado ja registrado'), ('admin', 'permitido', 'corrigir resultado ja registrado'),
      ('colab', 'permitido', 'remarcar cria novo agendamento'), ('colab', 'bloqueado', 'remarcar para o passado'),
      ('colab', 'permitido', 'pendente aparece fora do periodo'), ('outro', 'permitido', 'corrida mostra a equipe toda'),
      ('colab', 'permitido', 'corrida conta comparecimento')
    ) as x(quem, esperado, descricao)
  loop
    if v_a is null or v_c is null or v_l2 is null or (v_t.quem = 'outro' and v_o is null)
       or (v_t.descricao = 'agendar cliente de outro' and v_lo is null) or (v_t.descricao = 'agendar negocio sem consultor' and v_ls is null) then
      v_sem := v_sem + 1; continue;
    end if;
    v_n := 0;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', case v_t.quem when 'admin' then v_a when 'outro' then v_o else v_c end, 'role', 'authenticated')::text, true);
      perform set_config('role', 'authenticated', true);
      case v_t.descricao
        when 'agendar cliente proprio' then perform public.lb_agenda_criar(v_l2, now() + interval '1 day', 'online', 'ENSAIO');
          select count(*) into v_n from public.lb_agenda_lista(now(), now() + interval '2 days') x where x.lead_id = v_l2;
        when 'agendar cliente de outro' then perform public.lb_agenda_criar(v_lo, now() + interval '1 day', 'online'); v_n := 1;
        when 'agendar no passado' then perform public.lb_agenda_criar(v_l2, now() - interval '2 days', 'presencial'); v_n := 1;
        when 'agendar cliente que ja tem agendamento' then perform public.lb_agenda_criar(v_l1, now() + interval '1 day', 'online'); v_n := 1;
        when 'agendar mais de 120 dias' then perform public.lb_agenda_criar(v_l2, now() + interval '200 days', 'online'); v_n := 1;
        when 'agendar negocio sem consultor' then perform public.lb_agenda_criar(v_ls, now() + interval '1 day', 'online'); v_n := 1;
        when 'ver o proprio agendamento', 'ver agendamento de outro' then
          select count(*) into v_n from public.lb_agenda_lista(now() - interval '1 day', now()) x where x.id = v_ag;
        when 'ler a tabela direto de outro' then select count(*) into v_n from public.agendamentos where id = v_ag;
        when 'gravar na tabela direto' then insert into public.agendamentos (org_id, lead_id, vendedor_id, inicio) values (v_org, v_l2, v_vend, now()); v_n := 1;
        when 'registrar compareceu depois da hora' then perform public.lb_agenda_resultado(v_ag, 'compareceu', 'Gostou da proposta, vai pensar.');
          select count(*) into v_n from public.lb_agenda_lista(now() - interval '1 day', now()) x where x.id = v_ag and x.status = 'compareceu';
        when 'registrar compareceu antes da hora' then perform public.lb_agenda_criar(v_l2, now() + interval '1 day', 'online');
          perform public.lb_agenda_resultado((select id from public.lb_agenda_lista(now(), now() + interval '2 days') x where x.lead_id = v_l2), 'compareceu', 'Cliente veio e gostou.'); v_n := 1;
        when 'registrar sem dizer o que o cliente falou' then perform public.lb_agenda_resultado(v_ag, 'nao_compareceu', 'ok'); v_n := 1;
        when 'resultado invalido' then perform public.lb_agenda_resultado(v_ag, 'fechou', 'Cliente fechou na hora.'); v_n := 1;
        when 'registrar resultado de outro' then perform public.lb_agenda_resultado(v_ag, 'compareceu', 'Cliente veio e gostou.'); v_n := 1;
        when 'corrigir resultado ja registrado' then
          perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
          perform public.lb_agenda_resultado(v_ag, 'nao_compareceu', 'Cliente nao apareceu hoje.');
          perform set_config('request.jwt.claims', json_build_object('sub', case v_t.quem when 'admin' then v_a else v_c end, 'role', 'authenticated')::text, true);
          perform public.lb_agenda_resultado(v_ag, 'compareceu', 'Corrigido: o cliente veio sim.');
          select count(*) into v_n from public.lb_agenda_lista(now() - interval '1 day', now()) x where x.id = v_ag and x.status = 'compareceu';
        when 'remarcar cria novo agendamento' then perform public.lb_agenda_resultado(v_ag, 'remarcado', 'Pediu para remarcar amanha.', now() + interval '1 day');
          select count(*) into v_n from public.lb_agenda_lista(now(), now() + interval '2 days') x where x.remarcado_de = v_ag and x.status = 'agendado';
        when 'remarcar para o passado' then perform public.lb_agenda_resultado(v_ag, 'remarcado', 'Pediu para remarcar ontem.', now() - interval '1 day'); v_n := 1;
        when 'pendente aparece fora do periodo' then select count(*) into v_n from public.lb_agenda_lista(now() + interval '10 days', now() + interval '11 days') x where x.id = v_ag;
        when 'corrida mostra a equipe toda' then select count(*) into v_n from public.lb_agenda_corrida(now() - interval '1 day', now()) x where x.vendedor_id = v_vend and x.pendentes = 1;
        when 'corrida conta comparecimento' then perform public.lb_agenda_resultado(v_ag, 'compareceu', 'Gostou da proposta, vai pensar.');
          select count(*) into v_n from public.lb_agenda_corrida(now() - interval '1 day', now()) x where x.vendedor_id = v_vend and x.compareceu = 1 and x.marcados = 1;
      end case;
      raise exception using errcode = 'LBT01', message = 'desfaz este teste';
    exception
      when sqlstate 'LBT01' then v_res := case when v_n > 0 then 'permitido' else 'bloqueado' end;
      when insufficient_privilege or check_violation then v_res := 'bloqueado';
      when raise_exception then v_res := case when sqlerrm ~ '^(Sem permissão|Não dá para agendar|Este cliente já tem|Agende no máximo|Este negócio está sem consultor|Ainda não chegou|Escreva o que|Resultado inválido|O resultado já foi|Informe a nova data)' then 'bloqueado' else 'erro: ' || left(sqlerrm, 90) end;
      when others then v_res := 'erro: ' || left(sqlerrm, 90);
    end;
    if v_res = v_t.esperado then v_ok := v_ok + 1;
    else v_falhas := v_falhas + 1; v_linhas := v_linhas || E'\n- ' || v_t.quem || ' / ' || v_t.descricao || ': esperado ' || v_t.esperado || ', veio ' || v_res; end if;
  end loop;

  select md5(string_agg(x, '|' order by x)) into v_fp2 from (
    select l.id::text || l.status || coalesce(l.vendedor_id::text, '') as x from public.leads l
    union all select v.id::text || v.valor::text || coalesce(v.vendedor_id::text, '') from public.vendas v) q;
  raise exception using errcode = 'LBE01', message = format(E'ENSAIO CONCLUIDO - NADA FOI ALTERADO\nPASSOU: %s\nFALHAS: %s\nSEM DADOS PARA TESTAR: %s\nNEGOCIOS E VENDAS INTACTOS: %s%s',
    v_ok, v_falhas, v_sem, case when v_fp1 is not distinct from v_fp2 then 'SIM' else 'NAO' end, v_linhas);
end
$lb$;
