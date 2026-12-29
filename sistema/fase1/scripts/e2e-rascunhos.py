"""Chromium real: autosave, SIGKILL, IndexedDB, migração e concorrência entre abas."""
import os
import pathlib
import secrets
import signal
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]


def chrome(profile, executable):
    proc = subprocess.Popen([
        executable, '--headless', '--no-sandbox', '--disable-dev-shm-usage',
        '--remote-debugging-port=0', f'--user-data-dir={profile}', 'about:blank',
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    port_file = profile / 'DevToolsActivePort'
    for _ in range(100):
        if port_file.exists():
            return proc, int(port_file.read_text().splitlines()[0])
        assert proc.poll() is None
        time.sleep(.05)
    os.killpg(proc.pid, signal.SIGKILL)
    proc.wait()
    raise AssertionError('Chromium indisponível')


with tempfile.TemporaryDirectory(prefix='w9-drafts-') as td, sync_playwright() as p:
    tmp = pathlib.Path(td)
    env = {**os.environ, 'W9_DB': str(tmp / 'demo.sqlite'),
           'W9_SIGNING_KEY': secrets.token_hex(32), 'PORT': '0'}
    seed = subprocess.check_output(['node', 'src/fase1-db.js', sys.argv[1]],
                                   cwd=ROOT, env=env, text=True)
    pin = seed.strip().split('PINs: ')[-1].split(' / ')[0]
    server = subprocess.Popen(['node', 'src/server.js'], cwd=ROOT,
                              env=env, stdout=subprocess.PIPE, text=True)
    proc = None
    browser = None
    try:
        url = server.stdout.readline().strip().split('W9 local: ')[-1]
        assert url.startswith('http://127.0.0.1:')
        profile = tmp / 'chrome'
        executable = os.environ.get('W9_CHROMIUM', '/usr/bin/chromium')
        if executable == 'playwright':
            executable = p.chromium.executable_path

        def iniciar():
            global proc, browser
            proc, port = chrome(profile, executable)
            browser = p.chromium.connect_over_cdp(f'http://127.0.0.1:{port}')
            return browser.contexts[0]

        def login(page):
            page.goto(url)
            page.locator('#form [name=login]').fill('a1')
            page.locator('#form [name=pin]').fill(pin)
            page.locator('#form button').click()
            expect(page.locator('#lista button').first).to_be_visible()

        def ficha(page, indice=0, recuperar=False):
            if recuperar:
                page.once('dialog', lambda d: d.accept())
            page.locator('#lista button').nth(indice).click()
            expect(page.locator('#parecer')).to_be_visible()

        context = iniciar()
        first = context.new_page()
        login(first)
        ficha(first)
        conteudo = '33 caracteres persistidos antes do SIGKILL'
        first.locator('#parecer').press_sequentially(conteudo)
        expect(first.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')
        assert first.evaluate("""async texto => {
          const db=await new Promise(resolve=>{
            const req=indexedDB.open('w9-rascunhos');
            req.onsuccess=()=>resolve(req.result);
          });
          const rows=await new Promise(resolve=>{
            const req=db.transaction('fichas').objectStore('fichas').getAll();
            req.onsuccess=()=>resolve(req.result);
          });
          db.close();
          return rows.length===1 && !JSON.stringify(rows).includes(texto);
        }""", conteudo)
        os.killpg(proc.pid, signal.SIGKILL)
        assert proc.wait() == -signal.SIGKILL
        (profile / 'DevToolsActivePort').unlink(missing_ok=True)
        context = iniciar()
        first = context.new_page()
        login(first)
        ficha(first, recuperar=True)
        expect(first.locator('#parecer')).to_have_value(conteudo)

        other = context.new_page()
        login(other)
        ficha(other, recuperar=True)
        def snapshot(page):
            return page.evaluate("""async ()=>{
              const db=await new Promise((resolve,reject)=>{
                const req=indexedDB.open('w9-rascunhos');
                req.onsuccess=()=>resolve(req.result);
                req.onerror=()=>reject(req.error);
              });
              try {
                return await new Promise((resolve,reject)=>{
                  const tx=db.transaction('fichas');
                  const req=tx.objectStore('fichas').getAll();
                  tx.oncomplete=()=>resolve(req.result);
                  tx.onabort=()=>reject(tx.error);
                });
              } finally { db.close(); }
            }""")
        anterior = snapshot(first)
        assert len(anterior) == 1 and anterior[0]['raw']
        first.locator('#parecer').fill('alteração A')
        expect(first.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')
        vencedora = snapshot(first)
        assert len(vencedora) == 1 and vencedora[0]['raw']
        assert vencedora[0]['revisao'] != anterior[0]['revisao']
        assert vencedora[0]['raw'] != anterior[0]['raw']
        other.locator('#parecer').fill('alteração B')
        expect(other.locator('#estadoLocal')).to_contain_text('outra aba')
        expect(other.locator('#estadoLocal')).to_have_attribute('data-codigo', 'W9_RASCUNHO_CONFLITO')
        assert snapshot(other) == vencedora
        expect(other.locator('#parecer')).to_have_value('alteração B')
        other.locator('#salvar').click()
        expect(other.locator('#msg')).to_contain_text('Reabra a ficha antes de enviar')
        other.once('dialog', lambda d: d.accept())
        other.locator('#descartarLocal').click()
        # Aguarda a resposta do descarte, não o texto anterior do autosave.
        expect(other.locator('#estadoLocal')).to_have_text('Cópia local alterada em outra aba. Reabra a ficha.')
        expect(other.locator('#estadoLocal')).to_have_attribute('data-codigo', 'W9_RASCUNHO_CONFLITO')
        assert snapshot(other) == vencedora, 'Descarte obsoleto alterou a revisão ou a cifra vencedora'
        fresh = context.new_page()
        login(fresh)
        ficha(fresh, recuperar=True)
        expect(fresh.locator('#parecer')).to_have_value('alteração A')
        assert snapshot(fresh) == vencedora

        fresh = context.new_page()
        login(fresh)
        status = fresh.request.post(url+'/api/login', data={'evento':'demo','login':'a1','pin':pin})
        creds = status.json()
        rows = fresh.request.get(url+'/api/planilhas',
                                 headers={'Authorization':'Bearer '+creds['token']}).json()
        fresh.evaluate("""async ({scope,key,id})=>{
          const m=await import('/rascunho-local.js');
          const addr=m.enderecoLocal(scope,id);
          const raw=await m.cifrarLocal(await m.chaveLocal(key),addr,{
            dados:{itens:[{estado:'zero',ocorrencias:[],descritivo:''}],parecer:'rascunho legado'},
            versao:0,manifesto_hash:null,requisicao:null
          });
          localStorage.setItem(addr,raw);
        }""", {'scope':creds['localScope'], 'key':creds['localKey'], 'id':rows[1]['id']})
        ficha(fresh, 1, recuperar=True)
        expect(fresh.locator('#parecer')).to_have_value('rascunho legado')
        assert fresh.evaluate("Object.keys(localStorage).every(k=>!k.startsWith('w9:draft:'))")
        fresh.locator('#parecer').fill('X' * 128001)
        expect(fresh.locator('#estadoLocal')).to_contain_text('Alterações recentes não gravadas')
        reopen = context.new_page()
        login(reopen)
        ficha(reopen, 1, recuperar=True)
        expect(reopen.locator('#parecer')).to_have_value('rascunho legado')
        # CDP overrideQuotaForOrigin informa quota mas não garante falha de put
        # em IndexedDB (observado no CI 47580934473). Injeta a exceção da API
        # somente no limite de armazenamento; o código W9 e a transação são reais.
        saved = snapshot(reopen)
        reopen.evaluate("""()=>{
          const proto=IDBObjectStore.prototype;
          const original=proto.put;
          Object.defineProperty(window,'w9RestorePut',{configurable:true,value:()=>{proto.put=original;delete window.w9RestorePut;}});
          proto.put=function(...args){
            if(this.name==='fichas' && this.transaction.mode==='readwrite'){
              throw new DOMException('Quota de teste esgotada','QuotaExceededError');
            }
            return Reflect.apply(original,this,args);
          };
        }""")
        texto_quota = secrets.token_hex(1500)
        try:
            reopen.locator('#parecer').fill(texto_quota)
            expect(reopen.locator('#estadoLocal')).to_contain_text('Alterações recentes não gravadas')
            expect(reopen.locator('#estadoLocal')).to_have_attribute('data-codigo', 'W9_RASCUNHO_ESPACO')
            assert snapshot(reopen) == saved, 'A falha de quota alterou a revisão persistida'
            expect(reopen.locator('#parecer')).to_have_value(texto_quota)
        finally:
            reopen.evaluate("window.w9RestorePut()")
        reopen.locator('#salvarLocal').click()
        expect(reopen.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')
        assert snapshot(reopen) != saved
        ultima = context.new_page()
        login(ultima)
        ficha(ultima, 1, recuperar=True)
        expect(ultima.locator('#parecer')).to_have_value(texto_quota)
        print('Chromium: autosave cifrado após SIGKILL, conflito entre abas, migração e falha de quota injetada na API IndexedDB; revisão preservada e recuperada')
    finally:
        if proc and proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=10)
        server.terminate()
        server.wait(timeout=10)
