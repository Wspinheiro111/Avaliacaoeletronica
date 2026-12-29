"""Teste E2E opcional: Python + Playwright + Chromium. Usa banco temporário e catálogo externo."""
import argparse, os, pathlib, subprocess, tempfile, secrets
from playwright.sync_api import sync_playwright, expect

ROOT=pathlib.Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser()
parser.add_argument('catalogo',type=pathlib.Path)
parser.add_argument('--chromium',default=os.environ.get('W9_CHROMIUM','/usr/bin/chromium'))
args=parser.parse_args()
with tempfile.TemporaryDirectory(prefix='w9-e2e-') as td:
    env={**os.environ,'W9_DB':str(pathlib.Path(td)/'demo.sqlite'),'W9_SIGNING_KEY':secrets.token_hex(32),'PORT':'0'}
    seed=subprocess.check_output(['node','src/fase1-db.js',str(args.catalogo.resolve())],cwd=ROOT,env=env,text=True)
    pins=seed.strip().split('PINs: ')[-1].split(' / ')
    assert len(pins)==9
    server=subprocess.Popen(['node','src/server.js'],cwd=ROOT,env=env,stdout=subprocess.PIPE,text=True)
    try:
        url=server.stdout.readline().strip().split('W9 local: ')[-1]
        assert url.startswith('http://127.0.0.1:')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=None if args.chromium=='playwright' else args.chromium,args=['--no-sandbox'])
            for width,height in [(1024,768),(390,844)]:
                # Banco reinicializado por execução; no segundo viewport, testar visualização somente.
                page=browser.new_page(viewport={'width':width,'height':height})
                errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(url)
                def login(name,pin):
                    page.locator('[name=login]').fill(name);page.locator('[name=pin]').fill(pin);page.locator('#form button').click();expect(page.locator('#painel')).to_be_visible();expect(page.locator('#lista button').first).to_be_visible()
                def open_first(count):
                    expect(page.locator('#lista button')).to_have_count(count);page.locator('#lista button').first.click();expect(page.locator('#ficha')).to_be_visible()
                def logout():
                    page.locator('#sair').click();expect(page.locator('#login')).to_be_visible()
                def send():
                    page.once('dialog',lambda d:d.accept());page.locator('#enviar').click();expect(page.locator('#enviar')).to_be_hidden();expect(page.locator('#nota')).to_contain_text('Nota enviada')
                if width==1024:
                    login('a1',pins[0]);open_first(3)
                    page.locator('#parecer').fill('Cópia offline privada')
                    page.context.set_offline(True)
                    page.locator('#salvarLocal').click()
                    expect(page.locator('#estadoLocal')).to_contain_text('Cópia cifrada')
                    assert page.evaluate("Object.values(localStorage).every(x=>!x.includes('Cópia offline privada'))")
                    page.context.set_offline(False)
                    page.once('dialog',lambda d:d.accept());page.locator('#sair').click()
                    expect(page.locator('#login')).to_be_visible()
                    login('a2',pins[1]);open_first(3)
                    expect(page.locator('#parecer')).to_have_value('');logout()
                    page.reload();login('a1',pins[0]);page.once('dialog',lambda d:d.accept());open_first(3)
                    expect(page.locator('#parecer')).to_have_value('Cópia offline privada')
                    page.once('dialog',lambda d:d.accept());page.locator('#descartarLocal').click()
                    expect(page.locator('#estadoLocal')).to_contain_text('Cópia local excluída')
                    page.once('dialog',lambda d:d.accept());page.locator('#sair').click();expect(page.locator('#login')).to_be_visible()
                login('musica',pins[5]);open_first(3)
                if width==1024:
                    cards=page.locator('.criterio-complementar');expect(cards).to_have_count(11)
                    for n in range(11):cards.nth(n).locator('.estado').select_option('zero')
                    card=cards.nth(1);card.get_by_role('button',name='Adicionar ocorrência').click();card.locator('.peso').select_option('0.01');card.locator('.instrumento').fill('Violão');card.locator('.parte').fill('2');card.locator('.compasso').fill('12');card.locator('.descritivo').fill('Acorde trocado');page.locator('#parecer').fill('Parecer musical');page.locator('#salvar').click();expect(page.locator('#msg')).to_contain_text('Rascunho salvo');page.locator('#lista button').first.click();expect(page.locator('#parecer')).to_have_value('Parecer musical');send();expect(page.locator('#nota')).to_contain_text('0,990')
                else:expect(page.locator('#enviar')).to_be_hidden();expect(page.locator('#nota')).to_contain_text('0,990')
                # Mesa: a nota de quem avalia começa coberta, só aparece quando a pessoa toca e volta a ficar coberta ao abrir uma ficha.
                nota=page.locator('#nota');cor=lambda:page.locator('#nota .valor-nota').evaluate('e=>getComputedStyle(e).color')
                expect(nota).to_have_class('coberta');assert cor()=='rgba(0, 0, 0, 0)',cor()
                page.get_by_role('button',name='Mostrar nota').click();expect(nota).not_to_have_class('coberta');assert cor()!='rgba(0, 0, 0, 0)'
                page.locator('#lista button').first.click();expect(page.get_by_role('button',name='Mostrar nota')).to_be_visible();expect(nota).to_have_class('coberta')
                # Letra maior: guardada no aparelho só depois do toque, continua depois de recarregar e volta ao normal.
                tamanho=lambda:page.evaluate('getComputedStyle(document.documentElement).fontSize')
                assert tamanho()=='16px' and page.evaluate("localStorage.getItem('w9-letra')") is None
                page.get_by_role('button',name='Aumentar a letra').click();assert tamanho()=='18px'
                page.get_by_role('button',name='Aumentar a letra').click();assert tamanho()=='20px';expect(page.locator('#letraMaior')).to_be_disabled()
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                logout();page.reload();assert tamanho()=='20px';login('musica',pins[5])
                for _ in range(2):page.get_by_role('button',name='Diminuir a letra').click()
                assert tamanho()=='16px';expect(page.locator('#letraMenor')).to_be_disabled();page.evaluate("localStorage.removeItem('w9-letra')")
                logout()
                for j,q in [(6,'entrada'),(7,'saida'),(8,'indumentaria')]:
                    login(q,pins[j]);open_first(1)
                    expect(page.locator('.criterio-complementar')).to_have_count(4)
                    if width==1024:
                        values=['2.85','1.9','2.8','1.95'] if q=='indumentaria' else ['8.85','8.75','8.8','8.79']
                        for n,v in enumerate(values):page.locator('.criterio-complementar .valor').nth(n).fill(v)
                        if q=='indumentaria':
                            card=page.locator('#fiscalizacao');card.get_by_role('button',name='Adicionar ocorrência').click();card.locator('.peso').fill('0.1');card.locator('.participante').fill('14');card.locator('.descritivo').fill('Exemplo')
                        page.locator('#parecer').fill('Parecer de teste');send()
                    else:expect(page.locator('#enviar')).to_be_hidden()
                    expect(page.locator('#nota')).to_contain_text('9,500' if q=='indumentaria' else '8,797')
                    if q=='indumentaria':expect(page.locator('#nota')).to_contain_text('IND: −0,100')
                    logout()
                login('coord',pins[2]);page.locator('#lista button').filter(has_text='enviada').first.click()
                expect(page.locator('#nota')).to_contain_text('Nota enviada');expect(page.locator('#nota')).not_to_have_class('coberta');expect(page.locator('#verNota')).to_be_hidden();logout()
                assert not errors, errors
                page.close();print(f'E2E Chromium {width}x{height}: OK')
            browser.close()
    finally:
        server.terminate();server.wait(timeout=10)
