# W9 Avaliação Eletrônica — preparação de implantação (fase 1)

## Estado e limites

Candidato demonstrativo. **Não autoriza produção.** A ADR 001 mantém PostgreSQL local como autoridade exclusiva durante a competição. A réplica central não é ainda um portal de consulta completo. O runtime atual recusa W9_MODO=producao/production; não retirar essa proteção para fazer deploy. Fase 2, WhatsApp e regras de cálculo fora do escopo.

## Infraestrutura indicada pelo proprietário

- Hostinger KVM 2, 2 vCPU / 8 GB, Ubuntu 24.04, IP 179.197.67.44.
- DNS HostGator: A de avaliacao para esse IP (informação do proprietário; reconfirmar antes de publicar).
- Domínio: avaliacao.w9sistemas.com.br.
- Traefik existente protegido: não parar, remover, reiniciar, alterar redes/configuração ou volumes. O proprietário informou que os projetos Hermes já foram excluídos da VPS. A remoção e a liberação das portas 32768/32769 não foram verificadas diretamente; confirmar inventário e portas antes de qualquer uso. Não recriar, remover resíduos ou reutilizar recursos de outros projetos automaticamente.
- avaliacao-demo é protótipo nginx; manter até autorização explícita de substituição.
- Nome reservado para o futuro projeto: w9-avaliacao. Nunca reutilizar nome, rede privada ou volume de outro produto. Não criar nova VPS nem recurso pago sem autorização.
- Traefik existente deve terminar HTTPS; confirmar nomes reais do entrypoint, certresolver, rede externa, provider Docker, regras e serviços antes de qualquer alteração. websecure/letsencrypt são nomes informados, não verificados.

## Inspeção inicial na VPS (somente leitura)

Executar em terminal autorizado, sem copiar segredos para chats ou Git:

```sh
docker compose ls
docker ps --format '{{.Names}} {{.Image}} {{.Ports}} {{.Status}}'
docker network ls
docker volume ls
docker stats --no-stream
free -h
df -h
ss -lnt
```

Identificar o arquivo compose real do Traefik pela label de projeto/config_files e consultar localmente apenas entrypoints, resolver, rede e regras pertinentes. Não imprimir docker inspect completo, env, acme.json ou credenciais. Conferir DNS/TLS e registrar SHA/imagem, router e volume atuais do avaliacao-demo. Não usar docker system prune nem comandos globais de restart/down.

## Separação de funções

| Serviço | Localização | Autoridade |
|---|---|---|
| Servidor de avaliação e PostgreSQL 16 | Rede local do evento, com HTTPS confiável | Escrita exclusiva de notas |
| Tablets | Wi-Fi local | Rascunhos cifrados; nunca confirmação autônoma |
| Sincronizador | Servidor local | Envia réplica, não recalcula |
| Supabase W9 Avaliações | Central, após homologação | Ingestão e réplica |
| Hostinger | Portal/serviços centrais autorizados | Sem segunda autoridade de notas |

Não usar a VPS como fallback automático para os tablets. A origem HTTPS fixa e o certificado confiável devem funcionar no local mesmo sem internet. A rede Docker não substitui fencing físico.

## Contrato do futuro Compose central

Preparar em diretório próprio, com nome de projeto explícito, volumes exclusivos, serviço sem root quando possível, imagens com digest revisado, limites de CPU/RAM medidos, restart/healthchecks, rede de aplicação dedicada e somente o serviço de ingress ligado à rede externa efetiva do Traefik. PostgreSQL sem porta pública; credencial de runtime distinta da de migração; TLS verificado. Aplicação de consulta central sem permissões de escrita na autoridade de avaliação; não ligar o servidor de avaliação atual como segundo escritor.

Segredos em arquivo/env privado na VPS (permissões 0600, fora do build e do Git). Nunca imprimir config resolvido que contenha senhas. Não colocar credenciais em labels, URLs de browser ou logs. Validar compose config --quiet em CI antes de qualquer implantação; checar vulnerabilidades das imagens e medir consumo real.

## Homologação e troca do router

1. Fechar os portões da ADR 001, inclusive regras, impressão, Supabase isolado, recuperação física e auditoria independente.
2. Obter autorização específica de deploy do Will. Registrar SHA aprovado, digest das imagens, matriz de portas, redes, volumes, configuração do router e procedimento de rollback. Backup privado validado por restore.
3. Subir somente o projeto W9 em ambiente de homologação isolado e verificar health, acesso, TLS, integridade e consumo. Não interromper Traefik ou outros serviços existentes.
4. Após autorização da troca do domínio, conferir que apenas um router atende Host(`avaliacao.w9sistemas.com.br`); preservar configuração original do avaliacao-demo, parar **somente** esse projeto, ativar ingress W9 e verificar TLS e smoke test. Não apagar volumes, imagens ou projeto demo.
5. Em caso de falha, desativar somente o ingress W9 e restaurar o avaliacao-demo. Se houver escrita de negócio, bloquear novas escritas e reconciliar antes de qualquer rollback que possa perder dados. Não voltar banco por cópia antiga automaticamente.
6. Conferir que o Traefik e os demais serviços existentes continuam com o mesmo estado e que nenhuma porta ocupada foi reutilizada. Registrar observabilidade, uso de recursos e evidências.

## Evidência e pendências

Este documento não afirma que Docker/Traefik da VPS foram inspecionados, que o Compose definitivo já existe ou que o Supabase está homologado. Nenhuma conexão administrativa à VPS, publicação, alteração de DNS, custo, migração remota ou remoção do Hermes foi executada por este PR. A exclusão foi informada pelo proprietário. Não iniciar fase 2 neste PR.
