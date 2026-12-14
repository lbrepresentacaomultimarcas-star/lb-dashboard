-- LB CRM — REGISTRO DE ERROS DOS COLABORADORES
--
-- 100% ADITIVA: cria só a tabela nova `erros_app`. Nada existente muda.
-- Pode rodar mais de uma vez sem problema.
--
-- O que guarda: quando algo dá errado na tela de alguém (carregamento travado,
-- banco sem responder, erro de código), o sistema grava aqui quem, em qual
-- tela, quando e qual erro. O admin vê em Administrativo → Erros do sistema.
--
-- Quem lê e grava: SÓ o servidor (chave de serviço), pelas rotas
-- `/api/erros` (grava) e `/api/admin/erros` (lê, só admin). Pelo navegador,
-- ninguém acessa esta tabela direto: RLS ligada e nenhuma regra liberando.
--
-- Limpeza: registros com mais de 90 dias são apagados pelo próprio servidor.

do $lb$
begin
  execute $q$
    create table if not exists public.erros_app (
      id bigint generated always as identity primary key,
      criado_em timestamptz not null default now(),
      org_id uuid,
      profile_id uuid,
      nome text,
      papel text,
      tipo text not null check (tipo in ('codigo', 'rede', 'carga', 'lentidao', 'tela')),
      mensagem text not null,
      detalhe text,
      tela text,
      navegador text,
      online boolean
    )
  $q$;

  execute 'create index if not exists erros_app_org_criado on public.erros_app (org_id, criado_em desc)';

  execute 'alter table public.erros_app enable row level security';
  execute 'revoke all on public.erros_app from anon, authenticated';
end
$lb$;

-- Conferência: deve mostrar a tabela com RLS ligada (true).
select relname as tabela, relrowsecurity as rls_ligada
  from pg_class
 where relname = 'erros_app' and relnamespace = 'public'::regnamespace;
