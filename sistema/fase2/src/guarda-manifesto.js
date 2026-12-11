// D4: o fechamento do manifesto (fase 1) passa a respeitar a configuração do evento (tela 16).
// Registrada por montarFase2 com registrarGuardaManifesto(db, guarda); roda dentro da transação do manifesto,
// depois das validações da fase 1 e antes de gravar. Só LÊ a configuração; não altera nada da fase 1.
//
// Regras (as mesmas que a tela 09 já usava para DETECTAR divergência, agora aplicadas para IMPEDI-LA):
//  1. evento sem configuração vigente não fecha manifesto (409, W9_FASE2_EVENTO_SEM_CONFIGURACAO);
//  2. o número de avaliadores de cada quesito precisa ser igual ao configurado (409, W9_FASE2_ESCALA_DIVERGE_CONFIGURACAO).
// Não impõe categorias, revisor nem demais opções: nenhuma regra nova além do que o documento da fase 2 já tratava.
import { fail } from './erros.js';
import { adaptarBanco, exigirEsquema } from './esquema.js';
import { configuracaoVigente, CODIGO_SEM_CONFIGURACAO } from './rodeio.js';
import { QUESITOS } from './contexto.js';

export const CODIGO_ESCALA_DIVERGE = 'W9_FASE2_ESCALA_DIVERGE_CONFIGURACAO';

export function guardaManifesto(db, u, { avaliadores }) {
  const f2 = adaptarBanco(db);
  exigirEsquema(f2);
  const reg = configuracaoVigente(f2, u.evento_id);
  if (!reg) fail(409, 'Cadastre a configuração do evento (tela 16, em /fase2/rodeio) antes de fechar apresentações', { code: CODIGO_SEM_CONFIGURACAO });
  const divergencias = [];
  for (const q of QUESITOS) {
    const configurado = reg.config.quesitos[q].avaliadores, informado = avaliadores[q].length;
    if (informado !== configurado) divergencias.push(`${q}: configurado ${configurado}, manifesto ${informado}`);
  }
  if (divergencias.length) fail(409, 'A escala diverge da configuração do evento (' + divergencias.join('; ') + ')', { code: CODIGO_ESCALA_DIVERGE });
}
