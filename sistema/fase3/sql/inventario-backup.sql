-- Inventário conferível de um banco W9 (fases 1, 2 e 3), usado por deploy/fazer-backup.sh (no MESMO snapshot do
-- pg_dump) e por deploy/restaurar-backup.sh (no banco restaurado). Somente leitura. Uma linha por item, "chave|valor":
--   tabela|<schema>.<tabela>|<linhas>|<md5 do conjunto de linhas, independente de ordem física>
--   gatilhos|<schema>|<gatilhos de usuário habilitados>
-- psql -X -qAt -v ON_ERROR_STOP=1 -f inventario-backup.sql
SELECT 'formato|w9-inventario-v1';
SELECT format('SELECT %L || ''|'' || count(*) || ''|'' || coalesce(md5(string_agg(h, '''' ORDER BY h)), ''vazio'') FROM (SELECT md5(x::text) h FROM %I.%I x) s',
              'tabela|' || schemaname || '.' || tablename, schemaname, tablename)
  FROM pg_tables WHERE schemaname IN ('w9_avaliacao', 'w9_fase2', 'w9_fase3') ORDER BY schemaname, tablename
\gexec
SELECT 'gatilhos|' || n.nspname || '|' || count(*) FILTER (WHERE t.tgenabled <> 'D')
  FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid
  LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND NOT t.tgisinternal
 WHERE n.nspname IN ('w9_avaliacao', 'w9_fase2', 'w9_fase3') GROUP BY n.nspname ORDER BY n.nspname;
