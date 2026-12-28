"""Chromium: corrida controlada entre duas abas e resolução dos bloqueios locais."""
import asyncio
import os
import pathlib
import secrets
import subprocess
import sys
import tempfile

from playwright.async_api import async_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parents[1]
DADOS = {'itens': [{'estado': 'zero', 'ocorrencias': [], 'descritivo': ''}],
         'parecer': 'Revisão escolhida pelo avaliador'}


async def executar(url, pin, env):
    async with async_playwright() as playwright:
        chromium = os.environ.get('W9_CHROMIUM', '/usr/bin/chromium')
        browser = await playwright.chromium.launch(
            executable_path=None if chromium == 'playwright' else chromium,
            args=['--no-sandbox'])
        # As rotas do teste observam diretamente as requisições da página.
        context = await browser.new_context(service_workers='block')
        a, b = await context.new_page(), await context.new_page()
        credentials = await (await context.request.post(url+'/api/login',
            data={'evento': 'demo', 'login': 'a1', 'pin': pin})).json()
        headers = {'Authorization': 'Bearer '+credentials['token']}
        rows = await (await context.request.get(url+'/api/planilhas', headers=headers)).json()
        ids = [row['id'] for row in rows]

        async def login(page):
            await page.goto(url)
            await page.locator('#form [name=login]').fill('a1')
            await page.locator('#form [name=pin]').fill(pin)
            await page.locator('#form button').click()
            await expect(page.locator('#lista button').first).to_be_visible()

        async def abrir(page, indice):
            await page.locator('#lista button').nth(indice).click()
            await expect(page.locator('#parecer')).to_be_visible()

        async def guardar_no_dispositivo(page, indice, fonte, versao=0):
            return await page.evaluate("""async ({scope,key,id,dados,fonte,versao})=>{
              const m=await import('/rascunho-local.js');
              const addr=m.enderecoLocal(scope,id);
              const raw=fonte==='invalido'?'cifra inválida':
                await m.cifrarLocal(await m.chaveLocal(key),addr,{
                  dados,versao,manifesto_hash:null,requisicao:null
                });
              if(fonte==='legado')localStorage.setItem(addr,raw);
              else await m.trocarLocal(addr,(await m.lerRegistro(addr)).revisao,raw);
              return raw;
            }""", {'scope': credentials['localScope'], 'key': credentials['localKey'],
                   'id': ids[indice], 'dados': DADOS, 'fonte': fonte, 'versao': versao})

        async def address(page, indice):
            return await page.evaluate("""async ([scope,id])=>
              (await import('/rascunho-local.js')).enderecoLocal(scope,id)""",
                [credentials['localScope'], ids[indice]])

        async def confirmado(indice):
            return await (await context.request.get(url+'/api/planilhas/'+ids[indice],
                                                    headers=headers)).json()

        async def sem_escrita(page):
            reqs = []
            async def registrar(route):
                if route.request.method in ('PUT', 'POST'):
                    reqs.append(route.request.method)
                    await route.abort()
                else:
                    await route.continue_()
            await page.route('**/api/planilhas/**', registrar)
            try:
                await page.locator('#salvar').click()
                await expect(page.locator('#msg')).to_contain_text('Cópia local bloqueada')
                await page.locator('#enviar').click()
                await expect(page.locator('#msg')).to_contain_text('Cópia local bloqueada')
                assert reqs == []
            finally:
                await page.unroute('**/api/planilhas/**', registrar)

        await login(a)
        copia_v1 = await a.evaluate("""async ({scope,key,id,dados})=>{
          const m=await import('/rascunho-local.js');
          const addr=m.enderecoLocal(scope,id);
          const raw=await m.cifrarLocal(await m.chaveLocal(key),addr,{
            dados,versao:0,manifesto_hash:null,requisicao:null
          });
          const db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('w9-rascunhos',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('fichas');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
          });
          await new Promise((resolve,reject)=>{
            const tx=db.transaction('fichas','readwrite');
            tx.objectStore('fichas').put({raw,revisao:'revisao-v1'},addr);
            tx.oncomplete=resolve;
            tx.onabort=()=>reject(tx.error);
          });
          db.close();
          return raw;
        }""", {'scope': credentials['localScope'], 'key': credentials['localKey'],
               'id': ids[2], 'dados': DADOS})
        par = await a.evaluate("""async scope=>{
          const m=await import('/assinatura-local.js');
          const {spki,fingerprint}=await m.obterOuCriarPar(scope);
          return {spki,fingerprint};
        }""", credentials['localScope'])
        subprocess.run(['node', 'src/vincular-chave.js', 'demo', 'a1',
                        par['spki'], par['fingerprint']], cwd=ROOT, env=env,
                       check=True, stdout=subprocess.DEVNULL)
        await login(b)
        await abrir(b, 0)
        await abrir(a, 0)
        assert await a.evaluate("""async ([addr,raw])=>{
          const registro=await (await import('/rascunho-local.js')).lerRegistro(addr);
          return registro.raw===raw&&registro.revisao==='revisao-v1';
        }""", [await address(a, 2), copia_v1])
        await a.locator('.estado').select_option('zero')
        await a.locator('#parecer').fill(DADOS['parecer'])
        await expect(a.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')

        preparado = asyncio.Event()
        continuar = asyncio.Event()
        efetivado = asyncio.Event()
        confirmacoes = asyncio.Queue()

        async def nota_em_transito(route):
            data = route.request.post_data_json
            response = await route.fetch()
            assert response.ok
            if data.get('preparar_assinatura'):
                preparado.set()
                await continuar.wait()
                await route.fulfill(response=response)
            else:
                efetivado.set()
                # O servidor já confirmou. A aba será encerrada sem receber a resposta.
                await a.wait_for_event('close')

        a.on('dialog', lambda dialog: confirmacoes.put_nowait(dialog))
        await a.route('**/api/planilhas/*/enviar', nota_em_transito)
        envio = asyncio.create_task(a.locator('#enviar').click())
        primeiro = await asyncio.wait_for(confirmacoes.get(), 10)
        await primeiro.accept()
        await asyncio.wait_for(preparado.wait(), 10)
        continuar.set()
        assinatura = await asyncio.wait_for(confirmacoes.get(), 10)
        assert 'Assinar individualmente' in assinatura.message
        chave = await address(b, 0)
        assert await b.evaluate("""addr=>navigator.locks.request(addr,{ifAvailable:true},lock=>lock===null)""", chave)
        await assinatura.accept()
        await asyncio.wait_for(efetivado.wait(), 10)
        # Passado o envio final não há volta. Uma edição antes dele cancelaria o envio (TA-25, em ficha-rapida.e2e.mjs).
        await b.locator('#parecer').fill('Edição concorrente')
        await expect(b.locator('#estadoLocal')).to_contain_text('em uso em outra aba')
        await sem_escrita(b)
        assert (await confirmado(0))['planilha']['status'] == 'enviada'
        assert await b.evaluate("""async addr=>(await (await import('/rascunho-local.js')).lerRegistro(addr)).incerto""", chave)
        await a.close(run_before_unload=False)
        await envio
        b = await context.new_page()
        await login(b)
        await abrir(b, 0)
        await expect(b.locator('#estadoLocal')).to_contain_text('Recebido pelo servidor')
        assert await b.evaluate("""async addr=>(await (await import('/rascunho-local.js')).lerRegistro(addr)).raw===null""", chave)
        proof = await (await context.request.get(url+'/api/planilhas/'+ids[0]+'/comprovante',
                                                 headers=headers)).json()
        assert proof['snapshot']['dados']['parecer'] == DADOS['parecer']
        assert proof['snapshot']['assinatura_individual']['fingerprint'] == par['fingerprint']
        print('P2-02 Chromium: reserva na preparação, confirmação individual e COMMIT; aba encerrada sem ACK reconciliada')

        # O POST definitivo também pode falhar antes de alcançar o servidor.
        retry_page = await context.new_page()
        await login(retry_page)
        await abrir(retry_page, 1)
        await retry_page.locator('.estado').select_option('zero')
        await retry_page.locator('#parecer').fill(DADOS['parecer'])
        await expect(retry_page.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')
        tentativas = []

        async def perder_post(route):
            body = route.request.post_data_json
            if body.get('preparar_assinatura'):
                await route.continue_()
            else:
                tentativas.append(body)
                await route.abort()

        async def aceitar(dialog):
            await dialog.accept()
        retry_page.on('dialog', aceitar)
        await retry_page.route('**/api/planilhas/*/enviar', perder_post)
        await retry_page.locator('#enviar').click()
        await expect(retry_page.locator('#msg')).to_contain_text('A ficha continua guardada neste aparelho')
        assert (await confirmado(1))['planilha'] is None
        await retry_page.close(run_before_unload=False)
        retry_page = await context.new_page()
        retry_page.on('dialog', aceitar)
        await login(retry_page)
        await abrir(retry_page, 1)
        await expect(retry_page.locator('#estadoLocal')).to_contain_text('mesma versão')
        await expect(retry_page.locator('#parecer')).to_be_disabled()
        await expect(retry_page.locator('#descartarLocal')).to_be_hidden()
        await retry_page.locator('#salvar').click()
        await expect(retry_page.locator('#msg')).to_contain_text('bloqueada')

        async def observar_retry(route):
            body = route.request.post_data_json
            if not body.get('preparar_assinatura'):
                tentativas.append(body)
            await route.continue_()
        await retry_page.route('**/api/planilhas/*/enviar', observar_retry)
        await retry_page.locator('#enviar').click()
        await expect(retry_page.locator('#nota')).to_contain_text('Nota enviada')
        assert len(tentativas) == 2
        for campo in ('requisicao', 'versao', 'dados', 'manifesto_hash'):
            assert tentativas[0][campo] == tentativas[1][campo]
        print('P2-02 Chromium: perda antes do COMMIT preserva a tentativa e permite repetir somente a mesma versão')

        for nome in ('recusa', 'versao', 'migracao', 'invalido'):
            page = await context.new_page()
            await login(page)
            indice = 2
            current = (await confirmado(indice))['planilha']
            version = current['versao'] if current else 0
            raw = await guardar_no_dispositivo(page, indice, 'invalido' if nome == 'invalido' else 'idb', version)
            if nome == 'recusa':
                page.once('dialog', lambda dialog: dialog.dismiss())
            if nome == 'versao':
                response = await context.request.put(url+'/api/planilhas/'+ids[indice],
                    headers=headers, data={'versao': version, 'dados': DADOS})
                assert response.ok
            if nome == 'migracao':
                legado = await guardar_no_dispositivo(page, indice, 'legado', version)
            await abrir(page, indice)
            esperado = {'recusa': 'Cópia preservada', 'versao': 'a versão no servidor mudou',
                       'migracao': 'Ambas foram preservadas', 'invalido': 'inválida; preservada'}
            await expect(page.locator('#estadoLocal')).to_contain_text(esperado[nome])
            await sem_escrita(page)
            chave = await address(page, indice)
            async def armazenado():
                return await page.evaluate("""async addr=>{
                  const m=await import('/rascunho-local.js');
                  return [(await m.lerRegistro(addr)).raw,localStorage.getItem(addr)];
                }""", chave)
            assert await armazenado() == [raw, legado if nome == 'migracao' else None]
            page.once('dialog', lambda dialog: dialog.dismiss())
            await page.locator('#descartarLocal').click()
            assert (await armazenado())[0] == raw
            page.once('dialog', aceitar)
            await page.locator('#descartarLocal').click()
            await expect(page.locator('#estadoLocal')).to_contain_text('Cópia local excluída')
            assert await armazenado() == [None, None]
            await page.close()
        print('P2-07 Chromium: recusa, divergência de versão, falha de migração e cifra inválida bloqueiam PUT/POST até descarte confirmado')

        # P2-08: uma autorização de descarte antiga não pode atingir uma nova tentativa.
        page = await context.new_page()
        await login(page)
        indice = 2
        current = (await confirmado(indice))['planilha']
        assert current['status'] == 'rascunho' and current['versao'] > 0
        old = await page.evaluate("""async ({scope,key,id,dados,versao})=>{
          const m=await import('/rascunho-local.js');
          const addr=m.enderecoLocal(scope,id);
          const raw=await m.cifrarLocal(await m.chaveLocal(key),addr,{
            dados,versao,manifesto_hash:null,requisicao:'a'.repeat(32)
          });
          return m.reservarLocal(addr,async copia=>{
            const r=await copia.ler();
            return copia.trocar(r.revisao,raw,{incerto:true});
          });
        }""", {'scope': credentials['localScope'], 'key': credentials['localKey'],
                 'id': ids[indice], 'dados': DADOS, 'versao': current['versao']-1})
        await abrir(page, indice)
        await expect(page.locator('#estadoLocal')).to_contain_text('a versão no servidor mudou')
        await expect(page.locator('#descartarLocal')).to_be_visible()
        page.on('dialog', aceitar)
        await page.locator('#descartarLocal').click()
        await expect(page.locator('#estadoLocal')).to_contain_text('Cópia local excluída')
        await page.locator('.estado').select_option('zero')
        await page.locator('#parecer').fill('Nova tentativa após descarte autorizado')
        await expect(page.locator('#estadoLocal')).to_contain_text('Salvo neste aparelho')
        definitivos = []
        async def perder_nova_resposta(route):
            body = route.request.post_data_json
            if body.get('preparar_assinatura'):
                await route.continue_()
            else:
                definitivos.append(body)
                response = await route.fetch()
                assert response.ok
                await route.abort()
        await page.route('**/api/planilhas/*/enviar', perder_nova_resposta)
        await page.locator('#enviar').click()
        await expect(page.locator('#msg')).to_contain_text('A ficha continua guardada neste aparelho')
        chave = await address(page, indice)
        async def registro_atual():
            return await page.evaluate("""async addr=>
              (await import('/rascunho-local.js')).lerRegistro(addr)""", chave)
        novo = await registro_atual()
        assert novo['incerto'] and novo['raw'] and novo['revisao'] != old['revisao']
        assert len(definitivos) == 1 and definitivos[0]['requisicao'] != 'a'*32
        await expect(page.locator('#descartarLocal')).to_be_hidden()
        # Invocar o handler diretamente não pode contornar a proteção visual.
        await page.evaluate("document.getElementById('descartarLocal').onclick()")
        assert await registro_atual() == novo
        await page.close(run_before_unload=False)
        page = await context.new_page()
        await login(page)
        await abrir(page, indice)
        await expect(page.locator('#estadoLocal')).to_contain_text('Recebido pelo servidor')
        assert (await registro_atual())['raw'] is None
        proof = await (await context.request.get(url+'/api/planilhas/'+ids[indice]+'/comprovante',
                                                 headers=headers)).json()
        assert proof['snapshot']['requisicao']['id'] == definitivos[0]['requisicao']
        assert proof['snapshot']['dados']['parecer'] == 'Nova tentativa após descarte autorizado'
        import sqlite3
        with sqlite3.connect(env['W9_DB']) as db:
            assert db.execute("SELECT count(*) FROM auditoria WHERE acao='enviar' AND alvo=?",
                              (ids[indice],)).fetchone()[0] == 1
        print('P2-08 Chromium: autorização antiga não descarta nova tentativa incerta; reconciliação única confirmada')

        await browser.close()


with tempfile.TemporaryDirectory(prefix='w9-reserva-') as td:
    env = {**os.environ, 'W9_DB': str(pathlib.Path(td)/'demo.sqlite'),
           'W9_SIGNING_KEY': secrets.token_hex(32), 'PORT': '0'}
    seed = subprocess.check_output(['node', 'src/fase1-db.js', sys.argv[1]],
                                   cwd=ROOT, env=env, text=True)
    pin = seed.strip().split('PINs: ')[-1].split(' / ')[0]
    server = subprocess.Popen(['node', 'src/server.js'], cwd=ROOT,
                              env=env, stdout=subprocess.PIPE, text=True)
    try:
        url = server.stdout.readline().strip().split('W9 local: ')[-1]
        assert url.startswith('http://127.0.0.1:')
        asyncio.run(executar(url, pin, env))
    finally:
        server.terminate()
        server.wait(timeout=10)
