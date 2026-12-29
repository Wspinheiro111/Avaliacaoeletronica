"""Ensaio Chromium do supervisor PostgreSQL: mesmo perfil e origem após reinício."""
import json
import os
import pathlib
import sys
from playwright.sync_api import sync_playwright, expect

fase, url, perfil = sys.argv[1:4]
perfil = pathlib.Path(perfil)
parecer = "Rascunho preservado no reinício supervisionado"

with sync_playwright() as p:
    context = p.chromium.launch_persistent_context(
        str(perfil), headless=True, service_workers="block",
        executable_path=os.environ.get("W9_CHROMIUM", "/usr/bin/google-chrome"),
        args=["--no-sandbox"])
    try:
        page = context.pages[0]
        page.goto(url)
        page.locator("#form [name=login]").fill("a2")
        page.locator("#form [name=pin]").fill("223344")
        with page.expect_response(lambda r: r.url.endswith("/api/login")) as resposta:
            page.locator("#form button").click()
        assert resposta.value.ok
        cred = resposta.value.json()
        scope = cred["localScope"]
        headers = {"Authorization": "Bearer " + cred["token"]}
        rows = context.request.get(url + "/api/planilhas", headers=headers).json()
        ficha_id = rows[0]["id"]
        expect(page.locator("#lista button").first).to_be_visible()
        if fase == "antes":
            par = page.evaluate("""async scope=>{
              const {obterOuCriarPar}=await import('/assinatura-local.js');
              const {spki,fingerprint}=await obterOuCriarPar(scope);
              return {spki,fingerprint};
            }""", scope)
            page.locator("#lista button").first.click()
            page.locator(".estado").select_option("zero")
            page.locator("#parecer").fill(parecer)
            expect(page.locator("#estadoLocal")).to_contain_text("Salvo neste aparelho")
            (perfil / "w9-evidence.json").write_text(json.dumps({
                "url": url, "id": ficha_id, "scope": scope, "fingerprint": par["fingerprint"]
            }), encoding="utf-8")
            print(json.dumps(par))
        elif fase == "depois":
            evidencia = json.loads((perfil / "w9-evidence.json").read_text(encoding="utf-8"))
            assert evidencia["url"] == url and evidencia["id"] == ficha_id
            assert evidencia["scope"] == scope
            par = page.evaluate("""async scope=>{
              const {lerPar}=await import('/assinatura-local.js');
              const par=await lerPar(scope);
              return par ? {fingerprint:par.fingerprint,extractable:par.privada.extractable} : null;
            }""", scope)
            assert par == {"fingerprint": evidencia["fingerprint"], "extractable": False}
            page.on("dialog", lambda d: d.accept())
            page.locator("#lista button").first.click()
            expect(page.locator("#parecer")).to_have_value(parecer)
            requests = []
            def observar(route):
                body = route.request.post_data_json
                if not body.get("preparar_assinatura"):
                    requests.append(body)
                route.continue_()
            page.route("**/api/planilhas/*/enviar", observar)
            page.locator("#enviar").click()
            expect(page.locator("#nota")).to_contain_text("Nota enviada")
            assert len(requests) == 1
            repeticao = context.request.post(url + "/api/planilhas/" + ficha_id + "/enviar",
                                             headers=headers, data=requests[0])
            assert repeticao.ok and repeticao.json()["repeticao"] is True
            proof = context.request.get(url + "/api/planilhas/" + ficha_id + "/comprovante",
                                        headers=headers).json()["snapshot"]
            assert proof["dados"]["parecer"] == parecer
            assert proof["assinatura_individual"]["fingerprint"] == evidencia["fingerprint"]
            print(json.dumps({"id": ficha_id, "fingerprint": evidencia["fingerprint"]}))
        else:
            raise AssertionError("Fase desconhecida")
    finally:
        context.close()
