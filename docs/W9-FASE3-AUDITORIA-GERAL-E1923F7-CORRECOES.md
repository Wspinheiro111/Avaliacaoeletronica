# W9: correções da auditoria geral de 19/12/2026 (main e1923f7)

Relatório auditado: avaliação integrada das fases 1, 2 e 3 no SHA `e1923f7ec97f26c0b23c4e47fbd271dd0415d8e8`,
nota 8,7/10, 0 P1, 3 P2 e 3 P3. Este documento registra o que foi corrigido (um commit por achado, cada um com teste de
regressão), o que ficou como decisão do Will e o que depende da homologação oficial com a comissão.

Nada aqui foi mesclado na main nem implantado na VPS.

## 1. Achados corrigidos

| Achado | Commit | O que mudou | Regressão |
|---|---|---|---|
| P2-E19-01 datas inexistentes em prazos e horários | `cca2e76` | `instanteValido()` (fase 3, `conferencia.js`) confere mês, dia do mês (29/02 só em ano bissexto), hora, minuto, segundo e minutos do fuso antes do `Date.parse`, que no V8 desloca `2026-02-31` para 03/03. Usado nos quatro prazos da configuração e no início da ordem de apresentação (abrir e ajustar). | 3 testes em `sistema/fase3/test/auditoria-e1923f7.test.js` |
| P2-E19-02 nascimento posterior à data de referência | `fbf8008` | A conferência marca a linha em `dados_dancarinos` como bloqueio (impede enviar e aprovar), também quando a organização muda a data de referência depois do envio. Na substituição o pedido é recusado (400) e a conferência do pedido bloqueia. Nascido na própria data de referência continua válido (0 ano, menor). | 3 testes no mesmo arquivo; o de aprovação reproduz o cenário do relatório (autorização anexada, aprovação aceita em e1923f7) |
| P3-E19-04 testes de migração no Node 24 | `6fc0012` | Os fixtures do banco v8 abrem o SQLite com `defensive: false` (o Node 24 abre em modo defensivo e recusa `writable_schema`). Produção inalterada: a migração v9 não usa `writable_schema`. | fase 1 167/167 no Node 22.23.5 e no 24.24.0 (em e1923f7: 165/167 no Node 24) |
| P3-E19-05 diagnóstico na recuperação PostgreSQL | `7c1dcd9` | Falha de `initdb`/`pg_ctl`/`psql` da segunda instância traz comando, status, sinal, stderr, stdout e as últimas 40 linhas do log do servidor, antes da limpeza. Porta obtida do sistema em vez de sorteada sem conferência (causa provável da falha intermitente). | 1 teste no mesmo arquivo; recuperação PG16 9/9 |
| P3-E19-06 CI no SHA mesclado na main | `69ebc9b` | `main` entra no gatilho `push` do workflow. Os nomes dos 7 jobs exigidos pela regra da main não mudam. | 1 teste no mesmo arquivo (lê o workflow) |

### 1.1 Rodada residual (reauditoria do PR #23 em `9e14e2b`)

| Achado | Commit | O que mudou | Regressão |
|---|---|---|---|
| P3-E19-05 (residual) janela de corrida da porta e papéis sem conferência | `0c3531d` | `test/instancia-pg.js` passa a subir a segunda instância com retentativa limitada (3 tentativas): só repete quando o log do servidor mostra colisão de porta, troca de porta a cada tentativa e anota cada falha no diagnóstico. A carga dos papéis roda com `ON_ERROR_STOP=1` e `--single-transaction` (erro de SQL derruba a carga inteira e aparece no código de saída) e o conjunto de papéis da origem é comparado com o da cópia. `restauracao.e2e.mjs` usa esse auxiliar. | 4 testes no mesmo arquivo (1 sempre; 3 no PostgreSQL: porta tomada entre a consulta e o `pg_ctl start` sobe na 2ª tentativa; colisão em todas para no limite; erro de SQL na carga é detectado e nada fica aplicado) |
| P3-E19-07 precisão do horário da ordem | `15c9b59` | O horário da ordem é uma **previsão** em minutos (Will, 19/12: "o horário é só uma estimativa"). Abrir e ajustar recusam início com segundos diferentes de `:00` (400); `19:00` e `19:00:00` seguem aceitos, então a configuração gravada e o horário publicado de cada posição coincidem. A tela diz "início previsto … (hora e minuto)" e que os horários são previsão, não hora exata. O cálculo (`sorteio.js`) não mudou. | 2 testes no mesmo arquivo (ambos falham em `9e14e2b`) |

### 1.2 Rodada 3 (auditoria final de `08dbcdd`: 9,8, aprovado com ressalvas)

| Achado | Commit | O que mudou | Regressão |
|---|---|---|---|
| P3-E19-05 (residual) causa da falha pelo log acumulado | `c2b022f` | O `pg_ctl` acrescenta ao mesmo log a cada tentativa; a colisão era procurada no log inteiro, então uma falha de outra natureza depois de uma colisão era repetida e, no limite, chamada de colisão. Agora só o trecho escrito na tentativa atual decide (`colisaoNaTentativa`); o log inteiro segue no diagnóstico. | 2 testes (um sem PG; um no PG16: colisão seguida de porta inválida para na 2ª tentativa com `colisao=false`) |
| P3-E19-08 ordem legada com segundos no início | `9151b2b` | Ajuste que repete exatamente início, tempos e regras gravados (só presentes mudam) não passa pela regra de minutos, então uma ordem gravada antes dela registra presentes mesmo com o sorteio começado. Início novo ou alterado segue em minutos. O bloqueio do sorteio iniciado (409 `W9_FASE3_SORTEIO_INICIADO`) é conferido antes da validação do horário e continua valendo para horário, tempos e regras. | 2 testes |

## 2. P2-E19-03: frações de segundo no TPO (decidido pelo Will)

> Atualização de 22/12/2026: a precisão em segundos inteiros continua valendo, mas o cronômetro passou a só **sugerir** o TPO;
> o desconto depende da confirmação da coordenação. Ver `W9-FASE3-AUDITORIA-DA23173-CORRECOES.md`, item 01.

**Decisão do Will (19/12/2026): opção A, segundos inteiros truncados, como hoje.** Código não alterado; falta só registrar
a regra por escrito na nota de instrução ou no manual do evento (texto sugerido abaixo).

**Não alterado.** O motor (`descontoTempo`, fase 1) já trata fração corretamente: `1200,4 s` com limite de 20 min dá
−1,00. Quem descarta a fração é o cronômetro da coordenação ao vivo (`sistema/fase2/src/coordenacao.js`, função
`situacaoTablado`), que trunca a duração para segundos inteiros: 20min00s700 vira 1200 s e não gera desconto.

A regra "−1,00 por minuto ou fração" não diz qual é a precisão do cronômetro oficial. A escolha muda notas, então é do
Will e da comissão:

| Opção | Efeito |
|---|---|
| A. Segundos inteiros, truncados (comportamento atual) | 20min00s999 não desconta; 20min01s desconta −1,00. Igual a um cronômetro de mão que mostra só segundos. |
| B. Milissegundos | Qualquer excesso, mesmo 0,001 s, desconta −1,00. Mudança de uma linha em `situacaoTablado` + teste. |
| C. Décimos de segundo | Meio-termo; exige definir também se trunca ou arredonda. |

**Recomendação: A**, registrada por escrito na nota de instrução ou no manual do evento ("o tempo oficial é contado em
segundos inteiros; excesso inferior a 1 segundo não gera desconto"). Motivo: início e fim são marcados por um operador, e o
tempo de reação humana (cerca de 0,2 a 0,3 s) é maior que a fração que a opção B puniria. Se a comissão preferir B ou C, a
mudança é localizada e não toca o motor.

## 3. Pendências de homologação (dependem da comissão e do Will; não implementadas)

1. **Capacidade de avaliadores por quesito (Força A).** Atual × máximo regulamentar: Correção 3 × 4; Interpretação 5 × 5;
   Harmonia 3 × 4; Música 1 × 3; Indumentária 1 × 2. Falta a comissão confirmar a escala oficial e a regra de agregação
   das notas com mais avaliadores (média, descarte).
2. **Desempate pela avaliação musical paralela** e **sorteio quando o empate persistir** (procedimento, quem executa,
   registro em ata).
3. **Registro definitivo dos descontos regulamentares (REG)**: quem lança, com que justificativa e em que etapa da
   apuração. Hoje o resultado declara "REG não registrado".
4. **Ordem de apresentação integrada à coordenação ao vivo** (fase 3 → fase 2).
5. **Política de privacidade, retenção e descarte de documentos pessoais**, cópias de segurança e acesso a downloads
   (base já descrita em `docs/W9-FASE3-DADOS-PESSOAIS.md`).

Até a homologação, o uso recomendado continua: demonstração com dados fictícios, apresentação ao MTG e simulação integral
de rodeio. Evento oficial com dados pessoais reais e publicação de resultados oficiais aguardam os itens acima.
