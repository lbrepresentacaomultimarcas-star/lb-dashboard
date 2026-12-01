-- LB CRM — ENSAIO DO AVISO DE LANCE (NÃO ALTERA NADA)
-- Aplica, monta a carteira com dados reais, simula admin, consultor, outro consultor
-- e líder, e DESFAZ TUDO. Termina com um ERRO proposital "ENSAIO CONCLUIDO".

do $lb$
declare
  v_org uuid; v_a uuid; v_c uuid; v_vend uuid; v_o uuid; v_l uuid; v_item uuid; v_sem_cota uuid; v_data date; v_n bigint; v_res text;
  v_ok int := 0; v_falhas int := 0; v_sem int := 0; v_linhas text := ''; v_t record; v_info text := ''; v_fp1 text; v_fp2 text;
begin
  select md5(string_agg(x, '|' order by x)) into v_fp1 from (
    select l.id::text || l.status || coalesce(l.vendedor_id::text, '') as x from public.leads l
    union all select an.id::text || an.status from public.analises an
    union all select f.id::text || coalesce(f.grupo, '') || coalesce(f.cota, '') from public.fichas f) q;
  execute $q$
    create or replace function public.lb_grupo_normal(g text)
    returns text language sql immutable as $fn$
      select nullif(ltrim(regexp_replace(coalesce(g, ''), '\D', '', 'g'), '0'), '')
    $fn$
  $q$;

  -- 1) Tabelas ----------------------------------------------------------------
  execute $q$
    create table if not exists public.lance_assembleias (
      org_id uuid not null,
      grupo text not null,
      data date,
      fonte text not null default 'tabela' check (fonte in ('tabela', 'manual')),
      pdf_url text,
      alerta text,
      lido_em timestamptz not null default now(),
      primary key (org_id, grupo)
    )
  $q$;
  execute $q$
    create table if not exists public.lance_carteira (
      id uuid primary key default gen_random_uuid(),
      org_id uuid not null,
      analise_id uuid unique references public.analises(id) on delete cascade,
      lead_id uuid references public.leads(id) on delete set null,
      nome text not null,
      telefone text,
      grupo_auto text,
      cota_auto text,
      vendedor_auto uuid,
      grupo_manual text,
      cota_manual text,
      vendedor_manual uuid,
      conferir text,
      conferido_em timestamptz,
      contemplado_em date,
      ativo boolean not null default true,
      criado_em timestamptz not null default now(),
      atualizado_em timestamptz not null default now()
    )
  $q$;
  -- negócio fechado sem proposta: uma linha por negócio
  execute 'create unique index if not exists lance_carteira_so_lead on public.lance_carteira (lead_id) where analise_id is null';
  execute 'create index if not exists lance_carteira_org_idx on public.lance_carteira (org_id, ativo)';
  execute $q$
    create table if not exists public.lance_ofertas (
      carteira_id uuid not null references public.lance_carteira(id) on delete cascade,
      data date not null,
      situacao text not null check (situacao in ('ofertado', 'nao_quis')),
      pct numeric check (pct > 0 and pct <= 100),
      obs text,
      por uuid,
      por_nome text,
      em timestamptz not null default now(),
      primary key (carteira_id, data)
    )
  $q$;
  execute 'alter table public.lance_assembleias enable row level security';
  execute 'alter table public.lance_carteira enable row level security';
  execute 'alter table public.lance_ofertas enable row level security';

  -- 2) Monta a carteira a partir do que o CRM já tem ---------------------------
  execute $q$
    create or replace function public.lb_lance_montar(p_org uuid)
    returns int language plpgsql security definer set search_path = public as $fn$
    declare a record; v_lead uuid; v_qtd int; v_vend uuid; v_conf text; v_n int := 0; v_tel text;
    begin
      perform pg_advisory_xact_lock(hashtext('lb_lance_montar' || p_org::text));
      for a in
        select an.id, an.nome, an.telefone, an.lead_id, an.vendedor_id,
               public.lb_grupo_normal(f.grupo) as grupo, public.lb_grupo_normal(f.cota) as cota
          from public.analises an left join public.fichas f on f.analise_id = an.id
         where an.org_id = p_org and an.status = 'aprovado' and an.excluido_em is null
      loop
        v_lead := null; v_vend := null; v_conf := null;
        if a.lead_id is not null then
          select l.id, l.vendedor_id into v_lead, v_vend from public.leads l
           where l.id = a.lead_id and l.org_id = p_org and l.status = 'fechamento';
        end if;
        v_tel := public.lb_chave_telefone(a.telefone);
        if v_lead is null and length(v_tel) = 10 then
          select count(*) into v_qtd from public.leads l
           where l.org_id = p_org and l.status = 'fechamento' and public.lb_chave_telefone(l.telefone) = v_tel;
          if v_qtd = 1 then
            select l.id, l.vendedor_id into v_lead, v_vend from public.leads l
             where l.org_id = p_org and l.status = 'fechamento' and public.lb_chave_telefone(l.telefone) = v_tel;
          elsif v_qtd > 1 then
            v_conf := 'Mais de um negócio fechado com este telefone.';
          end if;
        end if;
        if v_lead is null and v_conf is null then
          v_conf := 'Proposta aprovada, mas o negócio não está em Fechamento.';
        end if;
        insert into public.lance_carteira as c
          (org_id, analise_id, lead_id, nome, telefone, grupo_auto, cota_auto, vendedor_auto, conferir)
        values (p_org, a.id, v_lead, a.nome, a.telefone, a.grupo, a.cota, coalesce(v_vend, a.vendedor_id), v_conf)
        on conflict (analise_id) do update set
          lead_id = excluded.lead_id, nome = excluded.nome, telefone = excluded.telefone,
          grupo_auto = excluded.grupo_auto, cota_auto = excluded.cota_auto,
          vendedor_auto = excluded.vendedor_auto,
          -- mudou o motivo: precisa conferir de novo
          conferido_em = case when c.conferir is distinct from excluded.conferir then null else c.conferido_em end,
          conferir = excluded.conferir, ativo = true, atualizado_em = now()
        where row(c.lead_id, c.nome, c.telefone, c.grupo_auto, c.cota_auto, c.vendedor_auto, c.conferir, c.ativo)
              is distinct from row(excluded.lead_id, excluded.nome, excluded.telefone, excluded.grupo_auto,
                                   excluded.cota_auto, excluded.vendedor_auto, excluded.conferir, true);
        v_n := v_n + 1;
      end loop;

      -- negócios em Fechamento sem proposta aprovada
      insert into public.lance_carteira as c (org_id, lead_id, nome, telefone, vendedor_auto)
      select p_org, l.id, l.nome, l.telefone, l.vendedor_id from public.leads l
       where l.org_id = p_org and l.status = 'fechamento'
         and not exists (select 1 from public.lance_carteira x where x.lead_id = l.id and x.analise_id is not null and x.ativo)
      on conflict (lead_id) where analise_id is null do update set
        nome = excluded.nome, telefone = excluded.telefone, vendedor_auto = excluded.vendedor_auto,
        ativo = true, atualizado_em = now()
      where row(c.nome, c.telefone, c.vendedor_auto, c.ativo)
            is distinct from row(excluded.nome, excluded.telefone, excluded.vendedor_auto, true);

      -- saiu de Fechamento / proposta excluída ou reprovada: some da carteira (o histórico fica)
      update public.lance_carteira c set ativo = false, atualizado_em = now()
       where c.org_id = p_org and c.ativo and (
         (c.analise_id is not null and not exists (
            select 1 from public.analises an where an.id = c.analise_id and an.status = 'aprovado' and an.excluido_em is null))
         or (c.analise_id is null and (
              not exists (select 1 from public.leads l where l.id = c.lead_id and l.status = 'fechamento')
              or exists (select 1 from public.lance_carteira x where x.lead_id = c.lead_id and x.analise_id is not null and x.ativo)))
       );
      return v_n;
    end
    $fn$
  $q$;

  -- 3) A lista que a tela usa (cada um só vê o que pode) -----------------------
  execute $q$
    create or replace function public.lb_lance_lista()
    returns table (id uuid, nome text, telefone text, grupo text, cota text, vendedor_id uuid, vendedor_nome text,
                   conferir text, conferido boolean, contemplado_em date, origem text,
                   credito numeric, lance_valor numeric, lance_pct numeric, com_lance boolean,
                   assembleia date, pdf_url text, alerta text,
                   situacao text, oferta_pct numeric, oferta_obs text, oferta_por text, oferta_em timestamptz,
                   resultado_oficial date)
    language sql stable security definer set search_path = public as $fn$
      select c.id, c.nome, c.telefone, e.grupo, e.cota, e.vend, v.nome,
             c.conferir, c.conferir is null or c.conferido_em is not null, c.contemplado_em,
             case when c.analise_id is null then 'negocio' else 'proposta' end,
             an.credito, an.lance_valor, an.lance_pct, coalesce(an.com_lance, false),
             g.data, g.pdf_url, g.alerta,
             o.situacao, o.pct, o.obs, o.por_nome, o.em,
             (select max(r.data_contemplacao) from public.resultados_contemplacoes r
               where r.org_id = c.org_id and public.lb_grupo_normal(r.grupo) = e.grupo
                 and public.lb_grupo_normal(r.cota) = e.cota)
        from public.lance_carteira c
        cross join lateral (select coalesce(c.grupo_manual, c.grupo_auto) as grupo,
                                   coalesce(c.cota_manual, c.cota_auto) as cota,
                                   coalesce(c.vendedor_manual, c.vendedor_auto) as vend) e
        left join public.analises an on an.id = c.analise_id
        left join public.vendedores v on v.id = e.vend
        left join public.lance_assembleias g on g.org_id = c.org_id and g.grupo = e.grupo
        left join public.lance_ofertas o on o.carteira_id = c.id and o.data = g.data
       where c.org_id = public.current_org_id() and c.ativo and public.pode_ver_vendedor(e.vend)
    $fn$
  $q$;

  -- 4) Marcar o que foi feito --------------------------------------------------
  execute $q$
    create or replace function public.lb_lance_marcar(p_id uuid, p_data date, p_situacao text, p_pct numeric default null, p_obs text default null)
    returns void language plpgsql security definer set search_path = public as $fn$
    declare c record;
    begin
      select x.id, coalesce(x.vendedor_manual, x.vendedor_auto) as vend, x.org_id, g.data into c
        from public.lance_carteira x
        left join public.lance_assembleias g on g.org_id = x.org_id and g.grupo = coalesce(x.grupo_manual, x.grupo_auto)
       where x.id = p_id and x.ativo;
      if not found or c.org_id is distinct from public.current_org_id() or not public.pode_ver_vendedor(c.vend) then
        raise exception 'Sem permissão para este cliente.';
      end if;
      if c.data is null or c.data <> p_data then
        raise exception 'A assembleia deste grupo mudou. Atualize a tela.';
      end if;
      if p_situacao = 'a_ofertar' then
        delete from public.lance_ofertas where carteira_id = p_id and data = p_data;
        return;
      end if;
      insert into public.lance_ofertas (carteira_id, data, situacao, pct, obs, por, por_nome)
      values (p_id, p_data, p_situacao, p_pct, nullif(trim(p_obs), ''), auth.uid(),
              (select coalesce(nullif(trim(nome), ''), email) from public.profiles where id = auth.uid()))
      on conflict (carteira_id, data) do update set situacao = excluded.situacao, pct = excluded.pct,
        obs = excluded.obs, por = excluded.por, por_nome = excluded.por_nome, em = now();
    end
    $fn$
  $q$;

  -- grupo e cota: quem vê o cliente completa o que falta; trocar o que já existe é do admin
  execute $q$
    create or replace function public.lb_lance_completar(p_id uuid, p_grupo text, p_cota text)
    returns void language plpgsql security definer set search_path = public as $fn$
    declare c record; v_admin boolean := public.tem_cargo('admin'); v_g text := public.lb_grupo_normal(p_grupo); v_c text := public.lb_grupo_normal(p_cota);
    begin
      select x.*, coalesce(x.grupo_manual, x.grupo_auto) as g, coalesce(x.cota_manual, x.cota_auto) as k into c
        from public.lance_carteira x where x.id = p_id and x.ativo;
      if not found or c.org_id is distinct from public.current_org_id()
         or not public.pode_ver_vendedor(coalesce(c.vendedor_manual, c.vendedor_auto)) then
        raise exception 'Sem permissão para este cliente.';
      end if;
      if v_g is null or v_c is null then raise exception 'Informe o grupo e a cota (só números).'; end if;
      if not v_admin and ((c.g is not null and c.g <> v_g) or (c.k is not null and c.k <> v_c)) then
        raise exception 'Só o administrador troca grupo e cota já preenchidos.';
      end if;
      update public.lance_carteira set grupo_manual = nullif(v_g, grupo_auto), cota_manual = nullif(v_c, cota_auto), atualizado_em = now()
       where id = p_id;
    end
    $fn$
  $q$;

  execute $q$
    create or replace function public.lb_lance_admin(p_id uuid, p_acao text, p_vendedor uuid default null, p_data date default null)
    returns void language plpgsql security definer set search_path = public as $fn$
    declare c record;
    begin
      select * into c from public.lance_carteira where id = p_id;
      if not found or c.org_id is distinct from public.current_org_id() or not public.tem_cargo('admin') then
        raise exception 'Só o administrador faz isso.';
      end if;
      if p_acao = 'consultor' then
        if not exists (select 1 from public.vendedores v where v.id = p_vendedor and v.org_id = c.org_id) then
          raise exception 'Consultor não encontrado.';
        end if;
        update public.lance_carteira set vendedor_manual = p_vendedor, atualizado_em = now() where id = p_id;
      elsif p_acao = 'conferido' then
        update public.lance_carteira set conferido_em = now(), atualizado_em = now() where id = p_id;
      elsif p_acao = 'contemplado' then
        update public.lance_carteira set contemplado_em = coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date), atualizado_em = now() where id = p_id;
      elsif p_acao = 'nao_contemplado' then
        update public.lance_carteira set contemplado_em = null, atualizado_em = now() where id = p_id;
      else
        raise exception 'Ação desconhecida.';
      end if;
    end
    $fn$
  $q$;

  -- assembleia informada à mão (quando a tabela não traz ou está errada)
  execute $q$
    create or replace function public.lb_lance_assembleia(p_grupo text, p_data date)
    returns void language plpgsql security definer set search_path = public as $fn$
    begin
      if not public.tem_cargo('admin') then raise exception 'Só o administrador faz isso.'; end if;
      if public.lb_grupo_normal(p_grupo) is null or p_data is null then raise exception 'Informe o grupo e a data.'; end if;
      insert into public.lance_assembleias (org_id, grupo, data, fonte)
      values (public.current_org_id(), public.lb_grupo_normal(p_grupo), p_data, 'manual')
      on conflict (org_id, grupo) do update set data = excluded.data, fonte = 'manual', alerta = null, lido_em = now();
    end
    $fn$
  $q$;

  execute $q$
    create or replace function public.lb_lance_atualizar()
    returns int language plpgsql security definer set search_path = public as $fn$
    begin
      if public.current_org_id() is null then raise exception 'Sem permissão.'; end if;
      return public.lb_lance_montar(public.current_org_id());
    end
    $fn$
  $q$;

  -- 5) Avisos: 3 dias antes, na véspera e no dia (até 11:30, hora de Brasília) --
  execute $q$
    create or replace function public.lb_lance_avisar(p_org uuid, p_so_usuario uuid default null)
    returns int language plpgsql security definer set search_path = public as $fn$
    declare v_agora timestamp := now() at time zone 'America/Sao_Paulo'; v_hoje date := v_agora::date; r record; v_n int := 0; v_tipo text;
    begin
      perform pg_advisory_xact_lock(hashtext('lb_lance_avisar' || p_org::text));
      for r in
        select p.id as usuario, g.data, count(*) as qtd,
               string_agg(split_part(trim(c.nome), ' ', 1) || ' (' || g.grupo || ')', ', ' order by c.nome) as quem
          from public.lance_carteira c
          join public.lance_assembleias g on g.org_id = c.org_id and g.grupo = coalesce(c.grupo_manual, c.grupo_auto)
          join public.profiles p on coalesce(p.vendedor_id, p.id) = c.org_id
               and coalesce(p.ativo, true) and coalesce(p.codigo_liberado, true)
               and (p.papel = 'admin' or p.vendedor_ref = coalesce(c.vendedor_manual, c.vendedor_auto))
         where c.org_id = p_org and c.ativo and c.contemplado_em is null
           -- quem está "a conferir" ou sem cota também é avisado: aviso a mais é melhor que lance perdido
           and g.data - v_hoje in (0, 1, 3)
           and (g.data > v_hoje or v_agora::time < time '11:30')
           and (p_so_usuario is null or p.id = p_so_usuario)
           and not exists (select 1 from public.lance_ofertas o where o.carteira_id = c.id and o.data = g.data)
         group by p.id, g.data
      loop
        v_tipo := 'lance_' || to_char(r.data, 'YYYYMMDD') || '_' || (r.data - v_hoje);
        if exists (select 1 from public.notificacoes n where n.user_id = r.usuario and n.tipo = v_tipo) then continue; end if;
        insert into public.notificacoes (org_id, user_id, tipo, titulo, mensagem, link, entidade)
        values (p_org, r.usuario, v_tipo,
          case r.data - v_hoje when 0 then '🚨 HOJE tem assembleia: oferte até 11:30'
                               when 1 then '⏰ Amanhã tem assembleia' else '🎯 Assembleia em 3 dias' end
            || ' — ' || r.qtd || case when r.qtd = 1 then ' cliente' else ' clientes' end,
          to_char(r.data, 'DD/MM') || ', lance até 11:30. ' || left(r.quem, 300), '/lances', 'lance');
        v_n := v_n + 1;
      end loop;
      return v_n;
    end
    $fn$
  $q$;
  -- reserva: ao abrir o CRM, cria só os avisos de quem está logado
  execute $q$
    create or replace function public.lb_lance_lembretes()
    returns int language plpgsql security definer set search_path = public as $fn$
    begin
      if auth.uid() is null or public.current_org_id() is null then return 0; end if;
      return public.lb_lance_avisar(public.current_org_id(), auth.uid());
    end
    $fn$
  $q$;

  -- 6) Quem pode chamar o quê ---------------------------------------------------
  execute 'revoke all on function public.lb_lance_montar(uuid) from public, anon, authenticated';
  execute 'revoke all on function public.lb_lance_avisar(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.lb_lance_montar(uuid) to service_role';
  execute 'grant execute on function public.lb_lance_avisar(uuid, uuid) to service_role';
  execute 'revoke all on function public.lb_lance_lista() from public, anon';
  execute 'revoke all on function public.lb_lance_marcar(uuid, date, text, numeric, text) from public, anon';
  execute 'revoke all on function public.lb_lance_completar(uuid, text, text) from public, anon';
  execute 'revoke all on function public.lb_lance_admin(uuid, text, uuid, date) from public, anon';
  execute 'revoke all on function public.lb_lance_assembleia(text, date) from public, anon';
  execute 'revoke all on function public.lb_lance_atualizar() from public, anon';
  execute 'revoke all on function public.lb_lance_lembretes() from public, anon';
  execute 'grant execute on function public.lb_lance_lista(), public.lb_lance_marcar(uuid, date, text, numeric, text), public.lb_lance_completar(uuid, text, text), public.lb_lance_admin(uuid, text, uuid, date), public.lb_lance_assembleia(text, date), public.lb_lance_atualizar(), public.lb_lance_lembretes() to authenticated';


  -- ===================== ENSAIO (tudo abaixo é desfeito) =====================
  select p.id, coalesce(p.vendedor_id, p.id) into v_a, v_org from public.profiles p
   where p.papel = 'admin' and coalesce(p.ativo, true) order by p.criado_em limit 1;
  perform public.lb_lance_montar(v_org);
  perform public.lb_lance_montar(v_org); -- rodar de novo não pode duplicar
  select format(E'\nCarteira: %s | da proposta: %s | so do negocio: %s | com grupo e cota: %s | a conferir: %s | sem consultor: %s | duplicadas: %s',
    count(*), count(analise_id), count(*) - count(analise_id), count(*) filter (where grupo_auto is not null and cota_auto is not null),
    count(*) filter (where conferir is not null), count(*) filter (where vendedor_auto is null),
    count(*) - count(distinct coalesce(analise_id, lead_id))) into v_info from public.lance_carteira where ativo;
  select p.id, p.vendedor_ref into v_c, v_vend from public.profiles p
   where p.papel = 'vendedor' and p.vendedor_ref is not null and coalesce(p.ativo, true) and coalesce(p.codigo_liberado, true)
     and coalesce(p.vendedor_id, p.id) = v_org order by p.criado_em limit 1;
  select p.id into v_o from public.profiles p
   where p.papel = 'vendedor' and p.vendedor_ref is distinct from v_vend and p.vendedor_ref is not null and coalesce(p.ativo, true)
     and coalesce(p.codigo_liberado, true) and coalesce(p.vendedor_id, p.id) = v_org order by p.criado_em limit 1;
  select p.id into v_l from public.profiles p where p.papel = 'lider' and p.vendedor_ref is distinct from v_vend
     and coalesce(p.ativo, true) and coalesce(p.codigo_liberado, true) and coalesce(p.vendedor_id, p.id) = v_org limit 1;
  select id into v_item from public.lance_carteira where ativo and analise_id is not null order by id limit 1;
  select id into v_sem_cota from public.lance_carteira where ativo and analise_id is null order by id limit 1;
  v_data := (now() at time zone 'America/Sao_Paulo')::date + 1;
  update public.lance_carteira set grupo_manual = '999999', cota_manual = '7', vendedor_manual = v_vend where id = v_item;
  update public.lance_carteira set grupo_manual = null, cota_manual = null, vendedor_manual = v_vend where id = v_sem_cota;
  insert into public.lance_assembleias (org_id, grupo, data) values (v_org, '999999', v_data)
    on conflict (org_id, grupo) do update set data = excluded.data;

  for v_t in select * from (values
      ('colab', 'permitido', 'ver o proprio cliente'), ('outro', 'bloqueado', 'ver cliente de outro'),
      ('lider', 'bloqueado', 'ver cliente de outro'), ('admin', 'permitido', 'ver o proprio cliente'),
      ('colab', 'permitido', 'marcar ofertado'), ('outro', 'bloqueado', 'marcar ofertado'),
      ('colab', 'bloqueado', 'marcar em data errada'), ('colab', 'bloqueado', 'situacao invalida'),
      ('colab', 'permitido', 'desfazer marcacao'),
      ('colab', 'permitido', 'completar grupo e cota vazios'), ('colab', 'bloqueado', 'trocar grupo ja preenchido'),
      ('admin', 'permitido', 'trocar grupo ja preenchido'),
      ('colab', 'bloqueado', 'marcar contemplado'), ('admin', 'permitido', 'marcar contemplado'),
      ('colab', 'bloqueado', 'mudar data da assembleia'), ('admin', 'permitido', 'mudar data da assembleia'),
      ('colab', 'bloqueado', 'ler a tabela direto'), ('colab', 'bloqueado', 'gravar na tabela direto'),
      ('colab', 'bloqueado', 'disparar aviso da empresa'), ('colab', 'bloqueado', 'montar carteira de outra empresa'),
      ('sistema', 'permitido', 'vespera avisa o consultor'), ('sistema', 'permitido', 'aviso nao repete'),
      ('sistema', 'bloqueado', 'avisar consultor que ja ofertou'), ('sistema', 'bloqueado', 'avisar cliente contemplado'),
      ('sistema', 'bloqueado', 'avisar faltando 2 dias'), ('sistema', 'permitido', 'avisar faltando 3 dias'),
      ('sistema', 'bloqueado', 'avisar depois da assembleia'), ('sistema', 'permitido', 'no dia so ate 11 e 30'),
      ('colab', 'permitido', 'lembrete so do proprio usuario')
    ) as x(quem, esperado, descricao)
  loop
    if v_a is null or v_c is null or v_item is null or v_sem_cota is null or (v_t.quem = 'outro' and v_o is null) or (v_t.quem = 'lider' and v_l is null) then
      v_sem := v_sem + 1; continue;
    end if;
    v_n := 0;
    begin
      if v_t.quem <> 'sistema' then
        perform set_config('request.jwt.claims', json_build_object('sub', case v_t.quem when 'admin' then v_a when 'outro' then v_o when 'lider' then v_l else v_c end, 'role', 'authenticated')::text, true);
        perform set_config('role', 'authenticated', true);
      end if;
      case v_t.descricao
        when 'ver o proprio cliente', 'ver cliente de outro' then select count(*) into v_n from public.lb_lance_lista() x where x.id = v_item;
        when 'marcar ofertado' then perform public.lb_lance_marcar(v_item, v_data, 'ofertado', 30, 'ENSAIO');
          select count(*) into v_n from public.lb_lance_lista() x where x.id = v_item and x.situacao = 'ofertado';
        when 'marcar em data errada' then perform public.lb_lance_marcar(v_item, v_data + 9, 'ofertado'); v_n := 1;
        when 'situacao invalida' then perform public.lb_lance_marcar(v_item, v_data, 'qualquer'); v_n := 1;
        when 'desfazer marcacao' then perform public.lb_lance_marcar(v_item, v_data, 'ofertado'); perform public.lb_lance_marcar(v_item, v_data, 'a_ofertar');
          select count(*) into v_n from public.lb_lance_lista() x where x.id = v_item and x.situacao is null;
        when 'completar grupo e cota vazios' then perform public.lb_lance_completar(v_sem_cota, '02074', '15');
          select count(*) into v_n from public.lb_lance_lista() x where x.id = v_sem_cota and x.grupo = '2074' and x.cota = '15';
        when 'trocar grupo ja preenchido' then perform public.lb_lance_completar(v_item, '888888', '7');
          select count(*) into v_n from public.lb_lance_lista() x where x.id = v_item and x.grupo = '888888';
        when 'marcar contemplado' then perform public.lb_lance_admin(v_item, 'contemplado');
          select count(*) into v_n from public.lb_lance_lista() x where x.id = v_item and x.contemplado_em is not null;
        when 'mudar data da assembleia' then perform public.lb_lance_assembleia('999999', v_data + 4); v_n := 1;
        when 'ler a tabela direto' then select count(*) into v_n from public.lance_carteira;
        when 'gravar na tabela direto' then insert into public.lance_carteira (org_id, nome) values (v_org, 'ENSAIO'); v_n := 1;
        when 'disparar aviso da empresa' then perform public.lb_lance_avisar(v_org); v_n := 1;
        when 'montar carteira de outra empresa' then perform public.lb_lance_montar(gen_random_uuid()); v_n := 1;
        when 'vespera avisa o consultor' then perform public.lb_lance_avisar(v_org);
          select count(*) into v_n from public.notificacoes where user_id = v_c and tipo = 'lance_' || to_char(v_data, 'YYYYMMDD') || '_1' and entidade = 'lance';
        when 'aviso nao repete' then perform public.lb_lance_avisar(v_org); perform public.lb_lance_avisar(v_org);
          select case when count(*) = 1 then 1 else 0 end into v_n from public.notificacoes where user_id = v_c and tipo = 'lance_' || to_char(v_data, 'YYYYMMDD') || '_1';
        when 'avisar consultor que ja ofertou' then insert into public.lance_ofertas (carteira_id, data, situacao) values (v_item, v_data, 'ofertado');
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and mensagem like '%(999999)%';
        when 'avisar cliente contemplado' then update public.lance_carteira set contemplado_em = v_data where id = v_item;
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and mensagem like '%(999999)%';
        when 'avisar faltando 2 dias' then update public.lance_assembleias set data = v_data + 1 where grupo = '999999';
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and mensagem like '%(999999)%';
        when 'avisar faltando 3 dias' then update public.lance_assembleias set data = v_data + 2 where grupo = '999999';
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and titulo like '%em 3 dias%' and mensagem like '%(999999)%';
        when 'avisar depois da assembleia' then update public.lance_assembleias set data = v_data - 2 where grupo = '999999';
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and mensagem like '%(999999)%';
        when 'no dia so ate 11 e 30' then update public.lance_assembleias set data = v_data - 1 where grupo = '999999';
          perform public.lb_lance_avisar(v_org, v_c); select count(*) into v_n from public.notificacoes where user_id = v_c and entidade = 'lance' and mensagem like '%(999999)%';
          v_n := case when (v_n > 0) = ((now() at time zone 'America/Sao_Paulo')::time < time '11:30') then 1 else 0 end;
        when 'lembrete so do proprio usuario' then perform public.lb_lance_lembretes(); perform set_config('role', 'postgres', true);
          select case when count(*) filter (where user_id = v_c) > 0 and count(*) filter (where user_id <> v_c) = 0 then 1 else 0 end into v_n from public.notificacoes where entidade = 'lance';
      end case;
      raise exception using errcode = 'LBT01', message = 'desfaz este teste';
    exception
      when sqlstate 'LBT01' then v_res := case when v_n > 0 then 'permitido' else 'bloqueado' end;
      when insufficient_privilege or check_violation then v_res := 'bloqueado';
      when raise_exception then v_res := case when sqlerrm ~ '^(Sem permissão|Só o administrador|A assembleia deste grupo mudou)' then 'bloqueado' else 'erro: ' || left(sqlerrm, 90) end;
      when others then v_res := 'erro: ' || left(sqlerrm, 90);
    end;
    if v_res = v_t.esperado then v_ok := v_ok + 1;
    else v_falhas := v_falhas + 1; v_linhas := v_linhas || E'\n- ' || v_t.quem || ' / ' || v_t.descricao || ': esperado ' || v_t.esperado || ', veio ' || v_res; end if;
  end loop;

  select md5(string_agg(x, '|' order by x)) into v_fp2 from (
    select l.id::text || l.status || coalesce(l.vendedor_id::text, '') as x from public.leads l
    union all select an.id::text || an.status from public.analises an
    union all select f.id::text || coalesce(f.grupo, '') || coalesce(f.cota, '') from public.fichas f) q;
  raise exception using errcode = 'LBE01', message = format(E'ENSAIO CONCLUIDO - NADA FOI ALTERADO\nPASSOU: %s\nFALHAS: %s\nSEM DADOS PARA TESTAR: %s\nNEGOCIOS, PROPOSTAS E FICHAS INTACTOS: %s%s%s',
    v_ok, v_falhas, v_sem, case when v_fp1 is not distinct from v_fp2 then 'SIM' else 'NAO' end, v_info, v_linhas);
end
$lb$;
