// Auditoria da23173, achado 03: sem a conexão com o PostgreSQL o processo não volta a funcionar sozinho (o canal nunca é reaberto,
// porque uma gravação pode ter ficado sem resposta). Em vez de ficar no ar recusando tudo, ele encerra com erro e quem o mantém
// (Docker com `restart: unless-stopped`, supervisor local ou o gerenciador de serviços) sobe outro com conexão nova.
// Nenhuma gravação é repetida: quem estava no meio de um pedido recebe o erro de sempre e confere antes de reenviar.
export function encerrarSemBanco(db,app,{prazoMs=3000,sair=()=>process.exit(1),log=console.error}={}){
 db.aoPerderConexao?.(()=>{
  log('Conexão com o PostgreSQL perdida; encerrando para reiniciar com conexão nova.');
  // Espera os pedidos em curso responderem; os fluxos ao vivo não terminam sozinhos, daí o prazo.
  setTimeout(sair,prazoMs);
  app.close(sair);
 });
}
