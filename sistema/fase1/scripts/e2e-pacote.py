"""Teste real de cold start offline. Exige catálogo externo, Playwright e Chromium."""
import os, pathlib, subprocess, tempfile, secrets, sys
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='w9-offline-e2e-') as td:
    env={**os.environ,'W9_DB':str(pathlib.Path(td)/'demo.sqlite'),'W9_SIGNING_KEY':secrets.token_hex(32),'PORT':'0'}
    seed=subprocess.check_output(['node','src/fase1-db.js',str(pathlib.Path(sys.argv[1]).resolve())],cwd=ROOT,env=env,text=True)
    pins=seed.strip().split('PINs: ')[-1].split(' / ')
    server=subprocess.Popen(['node','src/server.js'],cwd=ROOT,env=env,stdout=subprocess.PIPE,text=True)
    try:
        url=server.stdout.readline().strip().split('W9 local: ')[-1]
        assert url.startswith('http://127.0.0.1:')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=None if os.environ.get('W9_CHROMIUM')=='playwright' else os.environ.get('W9_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
            context=browser.new_context();page=context.new_page();page.goto(url)
            page.evaluate('navigator.serviceWorker.ready');page.reload()
            page.wait_for_function('navigator.serviceWorker.controller !== null')
            def login():
                page.locator('#form [name=login]').fill('a1');page.locator('#form [name=pin]').fill(pins[0]);page.locator('#form button').click();expect(page.locator('#lista button').first).to_be_visible()
            login();phrase='frase longa apenas para teste offline';page.locator('#maisOpcoes>summary').click();page.locator('#formPacote [name=frase]').fill(phrase);page.locator('#formPacote button').click();expect(page.locator('#estadoOffline')).to_contain_text('fichas cifradas');page.locator('#sair').click();expect(page.locator('#login')).to_be_visible();context.set_offline(True);page.close();page=context.new_page();page.goto(url);page.locator('#formOffline input').fill(phrase);page.locator('#formOffline button').click();expect(page.locator('#usuario')).to_contain_text('NÃO autenticado');page.locator('#lista button').first.click();expect(page.locator('#ficha')).to_be_visible();expect(page.locator('#enviar')).to_be_disabled();page.locator('#parecer').fill('Rascunho de contingência');page.locator('#salvarLocal').click();expect(page.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho');page.once('dialog',lambda d:d.accept());page.locator('#sair').click();context.set_offline(False);login();page.once('dialog',lambda d:d.accept());page.locator('#lista button').first.click();expect(page.locator('#parecer')).to_have_value('Rascunho de contingência')
            page.locator('.estado').select_option('zero')
            def lose_commit_response(route):
                if route.request.post_data_json.get('preparar_assinatura'):
                    route.continue_()
                    return
                response=route.fetch()
                assert response.ok, response.status
                route.abort()
            page.route('**/api/planilhas/*/enviar',lose_commit_response)
            page.once('dialog',lambda d:d.accept())
            page.locator('#enviar').click()
            expect(page.locator('#msg')).to_contain_text('A ficha continua guardada neste aparelho')
            page.unroute('**/api/planilhas/*/enviar')
            page.once('dialog',lambda d:d.accept())
            page.locator('#sair').click()
            expect(page.locator('#login')).to_be_visible()
            login()
            page.locator('#lista button').first.click()
            expect(page.locator('#nota')).to_contain_text('Nota enviada')
            expect(page.locator('#estadoLocal')).to_contain_text('Recebido pelo servidor')
            assert page.evaluate("""async ()=>{
              const db=await new Promise(resolve=>{
                const req=indexedDB.open('w9-rascunhos');
                req.onsuccess=()=>resolve(req.result);
              });
              const keys=await new Promise(resolve=>{
                const req=db.transaction('fichas').objectStore('fichas').getAllKeys();
                req.onsuccess=()=>resolve(req.result);
              });
              db.close();
              const {lerRegistro}=await import('/rascunho-local.js');
              const drafts=keys.filter(key=>key.startsWith('w9:draft:'));
              return drafts.length===1 && (await lerRegistro(drafts[0])).raw===null;
            }""")
            browser.close()
            print('E2E cold start offline e recuperação de confirmação: OK')
    finally:
        server.terminate();server.wait(timeout=10)
