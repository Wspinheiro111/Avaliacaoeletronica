"""Recupera pesos codificados por coluna, somente em candidato privado não homologado."""
import copy, hashlib, json, math, runpy, sys
from pathlib import Path
from collections import defaultdict
H = runpy.run_path(str(Path(__file__).with_name('conferir-fontes.py')))
norm, read_rows = H['norm'], H['read_rows']
# Códigos e posição na matriz de Correção; valores vêm exclusivamente do rodapé Peso da mesma aba.
CODES = dict(zip('Y Z AA AB AC AD AE AF AG AH AI AJ'.split(), 'S S1 S2 S3 S4 P1 P2 G1 G2 MG1 MG2 MG3'.split()))

def resolver(catalog, source):
    result = copy.deepcopy(catalog)
    index = defaultdict(list)
    for sheet, rows in source.items():
        name = rows.get(5, {}).get('B')
        if isinstance(name, str): index[norm(name)].append((sheet, rows))
    corrections, pending = [], []
    for dance, ficha in result.items():
        for i, item in enumerate(ficha['correcao']):
            if item['pesos']: continue
            evidence = {'danca': dance, 'indice': i, 'item': item['item']}
            tabs = index[norm(dance)]
            if len(tabs) != 1:
                pending.append({**evidence, 'motivo': 'aba ausente ou ambígua'}); continue
            sheet, rows = tabs[0]
            hits = [(n, r) for n, r in rows.items() if isinstance(r.get('B'), str) and norm(r['B']) == norm(item['item'])]
            legends = [(n,r) for n,r in rows.items() if isinstance(r.get('U'),str) and norm(r['U']) == 'PESO']
            if len(hits) != 1 or len(legends) != 1:
                pending.append({**evidence, 'motivo': 'critério ou legenda ausente/ambígua'}); continue
            n, row = hits[0]; ln, legend = legends[0]
            evidence.update({'planilha_xml': sheet, 'celula_criterio': f'B{n}'})
            codes = [(col,row[col]) for col in CODES if col in row]
            # Não inferir peso de linhas vazias, de outras danças ou de células misturadas.
            # Somente códigos conhecidos S/P/G; os códigos MG não foram conferidos nesta fonte.
            if not codes or row.get('X') != 'Z' or n >= ln or any(not isinstance(code,str) or code != CODES[col] or code.startswith('MG') for col,code in codes):
                pending.append({**evidence,'motivo':'sem códigos inequívocos na linha'}); continue
            vals = [legend.get(col) for col,_ in codes]
            if any(type(v) not in (int,float) or not math.isfinite(v) or not 0<v<=3 for v in vals) or len(set(vals))!=len(vals):
                pending.append({**evidence,'motivo':'legenda numérica inválida ou duplicada'}); continue
            # Exige confirmação independente na mesma aba e recusa qualquer divergência numérica.
            def confirm(col, value):
                observed = [r[col] for k,r in rows.items() if isinstance(r.get('B'),str) and k!=n and k<ln and r.get('X')=='Z' and type(r.get(col)) in (int,float)]
                return bool(observed) and all(v==value for v in observed)
            if not all(confirm(col,v) for (col,_),v in zip(codes,vals)):
                pending.append({**evidence,'motivo':'legenda sem confirmação por outra linha da mesma aba'}); continue
            item['pesos'] = vals
            corrections.append({**evidence,'pesos_propostos':vals,'evidencias':[{'codigo':code,'celula_codigo':f'{col}{n}','celula_peso':f'{col}{ln}','valor':v} for (col,code),v in zip(codes,vals)]})
    return result, corrections, pending

def main():
    if len(sys.argv)!=4: raise SystemExit('Uso: resolver-codigos-correcao.py CATALOGO_SANEADO PLANILHA_CORRECAO DIRETORIO_NOVO')
    catalog, source, out = map(Path,sys.argv[1:]); raw=catalog.read_bytes()
    result, changes, pending = resolver(json.loads(raw), read_rows(source))
    out.mkdir(mode=0o700,exist_ok=False)
    candidate=(json.dumps(result,ensure_ascii=False,indent=2)+'\n').encode()
    report={'estado':'candidato_privado_nao_homologado','sha256_origem':hashlib.sha256(raw).hexdigest(),'sha256_fonte':hashlib.sha256(source.read_bytes()).hexdigest(),'sha256_candidato':hashlib.sha256(candidate).hexdigest(),'correcoes':changes,'pendencias_correcao':pending,'pendencias_harmonia':sum(not x['pesos'] for f in result.values() for x in f['harmonia'])}
    for name, data in [('catalogo-candidato.json',candidate),('rastreabilidade.json',(json.dumps(report,ensure_ascii=False,indent=2)+'\n').encode())]:
        p=out/name
        with p.open('xb') as f:f.write(data)
        p.chmod(0o600)
    print(f'{len(changes)} propostas com referência de célula; {len(pending)} lacunas de Correção; {report["pendencias_harmonia"]} lacunas de Harmonia')
if __name__=='__main__':main()
