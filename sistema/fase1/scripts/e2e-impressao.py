"""Imprime o resultado e a prova de uma competição sintética autenticada no CI."""
import json, os, pathlib, re, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright, expect

cfg=json.load(sys.stdin)
def pdf_info(path):
    return subprocess.check_output(['pdfinfo',str(path)],text=True)
def pdf_text(path):
    return subprocess.check_output(['pdftotext','-layout',str(path),'-'],text=True)
def dimensions(info, landscape, width, height):
    match=re.search(r'Page size:\s+([\d.]+) x ([\d.]+) pts',info)
    assert match, info
    w,h=map(float,match.groups())
    assert (w>h)==landscape and abs(w-width)<3 and abs(h-height)<3,(w,h)
def page_count(info):
    return int(re.search(r'Pages:\s+(\d+)',info).group(1))

with tempfile.TemporaryDirectory(prefix='w9-print-ci-') as td, sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('W9_CHROMIUM','/usr/bin/google-chrome'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1280,'height':900})
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(cfg['url'])
    page.locator('#form [name=evento]').fill(cfg['evento'])
    page.locator('#form [name=login]').fill(cfg['login'])
    page.locator('#form [name=pin]').fill(cfg['pin'])
    page.locator('#form button').click()
    expect(page.locator('#formHistorico')).to_be_visible()
    page.locator('#formHistorico [name=id]').fill(cfg['ranking'])
    page.locator('#formHistorico button').click()
    expect(page.locator('#relatorioRanking')).to_be_visible()
    expect(page.locator('#tabelaRelatorio tbody tr')).to_have_count(3)
    assert page.locator('#tabelaRelatorio .descartada').count()>0
    assert sorted(page.locator('#tabelaRelatorio tbody tr td:last-child').all_text_contents())==['59,200','60,200','60,200']
    expect(page.locator('#metadadosRelatorio')).to_contain_text(cfg['hash'])
    def render(tipo,name):
        path=pathlib.Path(td)/name
        page.evaluate("(tipo)=>document.body.dataset.print=tipo",tipo)
        try:
            page.pdf(path=str(path),prefer_css_page_size=True,print_background=True)
        finally:
            page.evaluate("delete document.body.dataset.print")
        return pdf_info(path),pdf_text(path)
    info,text=render('ranking','ranking.pdf')
    dimensions(info,True,1190.55,841.89)
    assert page_count(info)==1,info
    for marker in ['Grupo fictício 0','Grupo fictício 1','Grupo fictício 2','60,200','59,200','não homologado']:
        assert marker.lower() in text.lower(),(marker,text)
    assert 'Entrar no evento' not in text
    # Teste de estresse visual exclusivamente sintético: replica linhas DOM sem publicar ou gravar notas.
    page.evaluate("""()=>{
      const body=document.querySelector('#tabelaRelatorio tbody'),base=body.firstElementChild;
      for(let i=0;i<100;i++){const tr=base.cloneNode(true);tr.children[1].textContent='MARCADOR'+String(i).padStart(3,'0');body.append(tr);}
    }""")
    info,text=render('ranking','ranking-longo.pdf')
    assert page_count(info)>1,info
    for i in range(100): assert f'MARCADOR{i:03d}' in text,i
    assert text.count('Entidade')>=2
    page.locator('#maisOpcoes>summary').click()
    page.locator('#codigoComprovante').fill(cfg['codigo'])
    page.locator('#formVerificar button').click()
    expect(page.locator('#comprovante')).to_be_visible()
    expect(page.locator('#conteudoComprovante')).to_contain_text('Assinatura individual ECDSA verificada')
    assert page.locator('#comprovante canvas').count()==1
    info,text=render('comprovante','ficha.pdf')
    dimensions(info,False,595.28,841.89)
    for marker in ['SEM VALIDADE OFICIAL','Assinatura individual ECDSA verificada','Autenticidade do registro','Simulação sintética']:
        assert marker in text,marker
    assert 'Resultado geral' not in text and 'Entrar no evento' not in text
    assert not errors,errors
    browser.close()
print('Impressão Chromium: ficha assinada A4, classificação A3 paisagem, 100 linhas adicionais paginadas com cabeçalho repetido; sem dados reais')
