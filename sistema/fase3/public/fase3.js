// Utilitários das telas da fase 3. Reaproveita a base das telas da fase 2 (login pela fase 1, sessão, perda de sessão,
// montagem de nós só com texto) e acrescenta formatação de dinheiro, datas e leitura de arquivos.
export { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, repetir } from '/fase2/comum.js';
import { h, sessao } from '/fase2/comum.js';

export const reais = centavos => (Number(centavos ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dataHora = iso => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const dataCurta = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—';
export const dataBr = ymd => /^\d{4}-\d{2}-\d{2}$/.test(ymd ?? '') ? ymd.split('-').reverse().join('/') : (ymd || '—');
export const ROTULO_SITUACAO = { rascunho: 'rascunho', em_analise: 'em análise', pendencia: 'pendência', aprovada: 'aprovado' };
export const ROTULO_PAGAMENTO = { pendente: 'aguardando', comprovante_enviado: 'comprovante enviado', confirmado: 'pago', isento: 'isento' };
export const ROTULO_PAR = { peao: 'Peão', prenda: 'Prenda' };
export const ROTULO_CATEGORIA = { mirim: 'Mirim', juvenil: 'Juvenil', adulta: 'Adulta', chiru: 'Xiru', veterana: 'Veterana', vaqueano: 'Vaqueano' };
const CLASSE = { rascunho: 'rascunho', em_analise: 'conferir', pendencia: 'urgente', aprovada: 'ok', pendente: 'conferir', comprovante_enviado: 'pronto', confirmado: 'ok', isento: 'ok',
  ok: 'ok', bloqueio: 'urgente', pendencia_item: 'conferir' };
export const etiqueta = (estado, texto) => h('span', { class: 'tag t-' + (CLASSE[estado] ?? estado) }, texto ?? ROTULO_SITUACAO[estado] ?? ROTULO_PAGAMENTO[estado] ?? estado);
// Auditoria da23173 (04): etiqueta e linhas do pagamento. "pago" só sem diferença; quem pagou menos que a taxa de hoje mostra quanto falta.
export const etiquetaPagamento = (pagamento, falta) => pagamento === 'confirmado' && falta > 0 ? etiqueta('pendencia_item', 'falta ' + reais(falta)) : etiqueta(pagamento);
export const situacaoPagamento = i => i.pagamento === 'confirmado' && i.quitacao.falta > 0 ? 'pago em parte' : ROTULO_PAGAMENTO[i.pagamento];
export const linhasQuitacao = i => i.pagamento !== 'confirmado' ? [] : [[i.quitacao.reconstruido ? 'Valor pago (calculado)' : 'Valor pago', reais(i.quitacao.pago), 'pago'],
  ...(i.quitacao.falta > 0 ? [['Falta pagar', reais(i.quitacao.falta), 'falta']] : i.quitacao.aMais > 0 ? [['Pago acima da taxa', reais(i.quitacao.aMais), 'a-mais']] : [])];
// Pagamento confirmado antes de o sistema gravar o valor: o que aparece é cálculo, nunca prova do que foi recebido.
export const avisoValorCalculado = (i, orientacao) => i.pagamento === 'confirmado' && i.quitacao.reconstruido ? h('div', { class: 'aviso', id: 'valor-calculado' },
  'Este pagamento foi confirmado em ' + dataHora(i.quitacao.confirmado_em) + ', quando o sistema ainda não gravava o valor. ' + reais(i.quitacao.pago) + ' é o cálculo pela taxa e pelo número de dançarinos daquele momento, não a prova do valor recebido. ' + orientacao) : null;
// Etapa 3C: situação de cada documento do grupo.
export const ROTULO_DOCUMENTO = { faltando: 'faltando', em_analise: 'em análise', devolvido: 'devolvido', aprovado: 'aprovado' };
const CLASSE_DOC = { faltando: 'urgente', em_analise: 'conferir', devolvido: 'urgente', aprovado: 'ok' };
export const etiquetaDocumento = s => h('span', { class: 'tag t-' + (CLASSE_DOC[s] ?? s), 'data-situacao': s }, ROTULO_DOCUMENTO[s] ?? s);
export const etiquetaItem = estado => etiqueta(estado === 'pendencia' ? 'pendencia_item' : estado, estado === 'ok' ? '✓' : estado === 'bloqueio' ? 'corrigir' : 'pendente');

// Lê um arquivo do aparelho como base64 (sem o prefixo data:).
export function lerArquivo(arquivo) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error ?? new Error('Falha ao ler o arquivo'));
    r.readAsDataURL(arquivo);
  });
}

// Baixa um anexo (ou, com rota 'documentos', uma versão de documento do grupo) com o token da sessão
// (o link direto não levaria o cabeçalho de autorização).
export async function baixar(anexo, rota = 'anexos') {
  const s = sessao();
  const r = await fetch('/api/fase3/' + rota + '/' + encodeURIComponent(anexo.id), { headers: { Authorization: 'Bearer ' + s?.token } });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.erro || 'Falha ao baixar'); }
  const url = URL.createObjectURL(await r.blob());
  const a = h('a', { href: url, download: anexo.nome }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Lista de conferência do regulamento (telas 17 e 18).
// P3-GERAL-13: inscrição aprovada mostra a conferência da aprovação (histórica) separada da conferência pelas regras vigentes.
export function conferenciasDaAprovacao(i) {
  const a = i.conferencia_aprovacao;
  if (!a) return [listaConferencia(i.conferencia)];
  const mudou = i.conferencia_mudou_desde_aprovacao;
  return [
    h('h3', { id: 'conf-aprovacao' }, 'Na aprovação (' + new Date(a.em).toLocaleString('pt-BR') + (a.config_versao ? ', configuração v' + a.config_versao : '') + ')'),
    a.registrada ? listaConferencia({ itens: a.itens }) : h('div', { class: 'muted' }, 'Aprovada antes de a conferência ser gravada na aprovação: só a data e a versão da configuração ficaram registradas.'),
    h('h3', { id: 'conf-vigente' }, i.conferencia.base_conferencia === 'composicao_vigente' ? 'Pelas regras vigentes hoje, com a composição atual do grupo (substituições aprovadas)' : 'Pelas regras e dados vigentes hoje'),
    mudou?.length ? h('div', { class: 'aviso', id: 'conf-mudou' }, 'Mudou desde a aprovação: ' + i.conferencia.itens.filter(x => mudou.includes(x.id)).map(x => x.rotulo).concat(mudou.filter(k => !i.conferencia.itens.some(x => x.id === k))).join('; ') + '. A aprovação continua valendo; a organização decide se algo precisa ser revisto.') : null,
    listaConferencia(i.conferencia)];
}

// P2-GERAL-09: contador de tentativas da ordem (tela, telão e ata).
export const textoTentativas = t => 'Rodada ' + t.rodada + ' · ' + t.reinicios + (t.reinicios === 1 ? ' reinício' : ' reinícios') + ' · ' +
  t.desfeitos + (t.desfeitos === 1 ? ' sorteio desfeito' : ' sorteios desfeitos') + ' · ' + t.trocas + (t.trocas === 1 ? ' troca' : ' trocas');

export function listaConferencia(conferencia) {
  return h('div', { class: 'conf' }, conferencia.itens.map(i => h('div', { class: 'conf-item ' + i.estado, 'data-item': i.id },
    h('span', { class: 'conf-rotulo' }, i.rotulo), h('span', { class: 'conf-detalhe' }, i.detalhe ?? ''), etiquetaItem(i.estado))));
}
