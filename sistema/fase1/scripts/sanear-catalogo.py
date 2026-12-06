"""Remove somente rodapés comprovados no XLSX fornecido, com trilha de origem.
Uso: python scripts/sanear-catalogo.py MATERIAL CATALOGO_NOVO RELATORIO
Não homologa pesos, não modifica a fonte nem banco existente.
"""
import copy, hashlib, json, os, runpy, sys
from pathlib import Path
from collections import defaultdict
helpers=runpy.run_path(str(Path(__file__).with_name('conferir-fontes.py')))
read_rows,norm=helpers['read_rows'],helpers['norm']
def hash_bytes(b): return hashlib.sha256(b).hexdigest()
def sanear(catalog_bytes, source_rows, source_hash):
    original=json.loads(catalog_bytes); result=copy.deepcopy(original); removed=[]; pending=[]
    index=defaultdict(list)
    for sheet,rows in source_rows.items():
        title=rows.get(5,{}).get('B')
        if isinstance(title,str): index[norm(title)].append((sheet,rows))
    for dance, ficha in original.items():
        keep=[]
        for i,item in enumerate(ficha['correcao']):
            if norm(item['item'])=='QUANTIDADE DE ITENS':
                matches=index[norm(dance)]
                if item['pesos'] or len(matches)!=1: raise ValueError(f'Rodapé ambíguo: {dance}/{i}')
                sheet,rows=matches[0]
                # Exact cell and no occurrence in the actual criterion column.
                if norm(str(rows.get(19,{}).get('U','')))!='QUANTIDADE DE ITENS' or any(norm(str(row.get('B','')))=='QUANTIDADE DE ITENS' for row in rows.values()):
                    raise ValueError(f'Rodapé não comprovado: {dance}/{i}')
                removed.append({'danca':dance,'indice_origem':i,'item':item,'planilha_xml':sheet,'celula':'U19','motivo':'Rótulo de contagem fora da coluna B de critérios'})
            else: keep.append(item)
        if not keep: raise ValueError(f'Correção sem critérios: {dance}')
        result[dance]['correcao']=keep
        for q in ('correcao','harmonia'):
            for i,item in enumerate(result[dance][q]):
                if not item['pesos']: pending.append({'danca':dance,'quesito':q,'indice_novo':i,'item':item['item'],'estado':'pendente_conferencia'})
    output=(json.dumps(result,ensure_ascii=False,indent=2)+'\n').encode()
    return output,{'estado':'demonstracao_nao_homologada','sha256_origem':hash_bytes(catalog_bytes),'sha256_planilha_correcao':source_hash,'sha256_catalogo_novo':hash_bytes(output),'dancas':len(result),'removidos':removed,'sem_pesos':pending}
def main():
    if len(sys.argv)!=4: raise SystemExit(__doc__)
    material, dest, report=map(Path,sys.argv[1:]); source=material/'01-planilhas-avaliacao/dancas-tradicionais/DT-Correcao-Coreografica-2026.xlsx'; catalog=material/'08-planilhas-por-danca/itens-por-danca-2026.json'
    if dest.resolve()==report.resolve() or dest.exists() or report.exists(): raise ValueError('Destinos novos e distintos obrigatórios')
    output,audit=sanear(catalog.read_bytes(),read_rows(source),hash_bytes(source.read_bytes()))
    created=[]
    try:
        for path,content in [(dest,output),(report,(json.dumps(audit,ensure_ascii=False,indent=2)+'\n').encode())]:
            fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);created.append(path)
            with os.fdopen(fd,'wb') as f:f.write(content)
    except Exception:
        for p in created:p.unlink()
        raise
    print(f"{audit['dancas']} danças, {len(audit['removidos'])} rodapés removidos, {len(audit['sem_pesos'])} itens sem pesos (pendentes).")
if __name__=='__main__':main()
