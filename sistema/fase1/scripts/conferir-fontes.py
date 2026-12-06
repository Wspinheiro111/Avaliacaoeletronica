"""Conferência privada, somente leitura, do catálogo contra células OOXML das planilhas.
Não interpreta faixas nem promove o regulamento. Uso: python scripts/conferir-fontes.py MATERIAL SAIDA.json
"""
import collections, hashlib, json, re, sys, unicodedata, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET
NS={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
def norm(s):
    return ' '.join(''.join(c for c in unicodedata.normalize('NFD',s.upper()) if unicodedata.category(c)!='Mn').split())
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def read_rows(p):
    with zipfile.ZipFile(p) as z:
        strings=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            strings=[''.join(t.text or '' for t in e.findall('.//m:t',NS)) for e in ET.fromstring(z.read('xl/sharedStrings.xml'))]
        sheets={}
        for file in z.namelist():
            if not re.fullmatch(r'xl/worksheets/sheet\d+\.xml',file):continue
            rows={}
            for row in ET.fromstring(z.read(file)).findall('.//m:row',NS):
                cells={}
                for c in row.findall('m:c',NS):
                    v=c.find('m:v',NS); col=re.sub(r'\d+$','',c.attrib['r']);t=c.get('t')
                    if t=='inlineStr': value=''.join(x.text or '' for x in c.findall('.//m:t',NS))
                    elif v is None or v.text is None:continue
                    elif t=='s':value=strings[int(v.text)]
                    elif t in ('str','b','e'): value=v.text
                    else:
                        try:value=float(v.text)
                        except ValueError:value=v.text
                    cells[col]=value
                rows[int(row.attrib['r'])]=cells
            sheets[file]=rows
        return sheets

def conferir(material):
    base=material/'01-planilhas-avaliacao'/'dancas-tradicionais'; cp=material/'08-planilhas-por-danca'/'itens-por-danca-2026.json'; cat=json.loads(cp.read_text()); result=[]; fontes=[]
    for q,filename,col,title_row in [('correcao','DT-Correcao-Coreografica-2026.xlsx','B',5),('harmonia','DT-Harmonia-de-Conjunto-2026.xlsx','A',3)]:
        p=base/filename; fontes.append({'arquivo':filename,'sha256':sha(p)}); sheets=read_rows(p)
        index=collections.defaultdict(list)
        for path,rows in sheets.items():
            title=rows.get(title_row,{}).get(col)
            if isinstance(title,str):index[norm(title)].append((path,rows))
        for dance,f in cat.items():
            # Aliases documentados nas próprias abas do arquivo de Harmonia.
            alias={'CARANGUEJO':'CARANGUEIJO','MEIA-CANHA':'MEIA CANHA'} if q=='harmonia' else {}
            matches=index.get(norm(alias.get(dance,dance)),[])
            for i,item in enumerate(f[q]):
                r={'quesito':q,'danca':dance,'indice':i,'item':item['item'],'pesos_extrato':item['pesos'],'arquivo':filename,'ocorrencias_fonte':[],'avisos':[]}
                for sheet,rows in matches:
                    for row,cells in rows.items():
                        txt=cells.get(col)
                        if isinstance(txt,str) and norm(txt)==norm(item['item']):
                            values=[{'celula':k+str(row),'valor':v} for k,v in cells.items() if isinstance(v,(float,int)) and 0<v<=3]
                            r['ocorrencias_fonte'].append({'planilha_xml':sheet,'celula_criterio':col+str(row),'pesos':values})
                occ=r['ocorrencias_fonte']
                if len(occ)!=1:r['avisos'].append('sem_correspondencia_unica')
                elif [x['valor'] for x in occ[0]['pesos']]!=item['pesos']:r['avisos'].append('pesos_diferentes_da_linha')
                if not item['pesos']:r['avisos'].append('sem_pesos_no_extrato')
                if re.match(r'^(quantidade de itens|total|nota final|peso|parecer)',item['item'],re.I):r['avisos'].append('possivel_rotulo_de_rodape')
                result.append(r)
    return {'estado':'conferencia_documental_nao_homologada','sha256_catalogo':sha(cp),'fontes':fontes,'totais':dict(collections.Counter(a for r in result for a in r['avisos'])),'itens':result}
if __name__=='__main__':
    if len(sys.argv)!=3:raise SystemExit('Uso: MATERIAL SAIDA.json')
    data=conferir(Path(sys.argv[1]));
    with open(sys.argv[2],'x',encoding='utf8') as f:json.dump(data,f,ensure_ascii=False,indent=2)
    print(len(data['itens']),data['totais'])
