// Etapa 3D: lista VIGENTE do grupo. A inscrição aprovada é imutável (gatilho da 3A); as substituições aprovadas
// (f3_substituicao, situacao 'aprovada') são aplicadas em ordem de `sequencia` sobre a lista da inscrição.
// Quem saiu é trocado no mesmo lugar por quem entrou. Usado por documentos (3C), conflitos entre grupos (3A) e portaria (3D).
import { normalizarDocumento } from './conferencia.js';

export function dancarinosVigentes(db, r) {
  const lista = JSON.parse(r.dados).dancarinos.map(d => ({ ...d }));
  const aprovadas = db.prepare("SELECT sai_ref, entra FROM f3_substituicao WHERE inscricao_id=? AND situacao='aprovada' ORDER BY sequencia").all(r.id);
  for (const s of aprovadas) {
    const i = lista.findIndex(d => normalizarDocumento(d.documento) === s.sai_ref);
    if (i >= 0) lista[i] = JSON.parse(s.entra);
  }
  return lista;
}

export const dadosVigentes = (db, r) => ({ ...JSON.parse(r.dados), dancarinos: dancarinosVigentes(db, r) });
