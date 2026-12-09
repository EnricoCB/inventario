import './tz.js'; // primeiro: fixa o fuso antes de qualquer data
import './log.js'; // depois: tudo o que sair no console vai também para DATA_DIR/logs/
import http from 'node:http';

// Ciclo de vida do processo. Ordem: (1) pega a porta; (2) só então abre o banco e carrega as rotas —
// uma segunda cópia do app (porta ocupada) sai sem tocar no banco; (3) agenda os backups;
// (4) ao parar (Ctrl+C, fechar a janela, parar o serviço), fecha o servidor e o banco de forma limpa.

const port = Number(process.env.PORT) || 3001;
const server = http.createServer();

// enquanto o banco e as rotas carregam (menos de 1 s), quem chegar recebe 503 em vez de ficar pendurado
let handler = (_req, res) => {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Retry-After', '2');
  res.end(JSON.stringify({ error: 'O servidor está iniciando. Tente de novo em instantes.' }));
};
server.on('request', (req, res) => handler(req, res));

server.on('error', (err) => {
  if (server.listening) {
    // já estava no ar (ex.: sem descritores de arquivo): registra e reinicia limpo
    console.error('Erro no servidor HTTP:', err);
    encerrar(1, 'erro no servidor HTTP');
    return;
  }
  if (err.code === 'EADDRINUSE') {
    console.error(
      `A porta ${port} já está em uso — o Estoque TI já está aberto em outra janela? Feche-a ou use PORT=${port + 1}`
    );
  } else if (err.code === 'EACCES') {
    console.error(`Sem permissão para usar a porta ${port}. Use outra porta (ex.: PORT=3001).`);
  } else {
    console.error(`Não consegui abrir a porta ${port}: ${err.message}`);
  }
  // sem stack trace; o log em arquivo já foi gravado (síncrono). Sai com 1 quando o console esvaziar.
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 300).unref();
});

/** módulos carregados depois da porta (banco, backup) */
let mods = null;
let encerrando = false;

/** Encerramento limpo: para de aceitar conexões, espera o backup em andamento, consolida e fecha o banco. */
async function encerrar(codigo, motivo) {
  if (encerrando) return;
  encerrando = true;
  console.log(`Encerrando o servidor (${motivo})…`);
  // se algo travar, sai assim mesmo (o banco em WAL continua íntegro)
  setTimeout(() => {
    console.error('O encerramento demorou demais; saindo assim mesmo.');
    process.exit(codigo || 1);
  }, 15_000).unref();
  await new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeIdleConnections?.();
    // requisições longas: corta depois de 3 s
    setTimeout(() => {
      server.closeAllConnections?.();
      resolve();
    }, 3000).unref();
  });
  try {
    if (mods) {
      await mods.backup.pararBackups();
      mods.db.fecharBanco();
    }
    console.log('Servidor encerrado.');
  } catch (err) {
    console.error('Erro ao encerrar:', err);
    codigo = codigo || 1;
  }
  process.exit(codigo);
}

const sinais = ['SIGINT', 'SIGTERM', 'SIGHUP'];
// Windows: Ctrl+Break (SIGBREAK); fechar a janela do console chega como SIGHUP
if (process.platform === 'win32') sinais.push('SIGBREAK');
for (const s of sinais) process.on(s, () => encerrar(0, s));

process.on('uncaughtException', (err) => {
  console.error('Erro inesperado (o servidor vai reiniciar):', err);
  if (encerrando) process.exit(1);
  encerrar(1, 'erro inesperado');
});
process.on('unhandledRejection', (reason) => {
  console.error('Promessa rejeitada sem tratamento:', reason);
});

server.listen(port, async () => {
  try {
    const [{ criarApp }, db, backup, { codigoDePrimeiroAcesso }] = await Promise.all([
      import('./app.js'),
      import('./db.js'),
      import('./backup.js'),
      import('./routes.js'),
    ]);
    mods = { db, backup };
    if (encerrando) return;
    handler = criarApp();
    // nenhum usuário ainda: quem abrir o app de outro aparelho precisa deste código para criar a
    // primeira conta (na própria máquina, em http://localhost:PORTA, não precisa). Numa escrita só, com
    // o endereço: quem lê o console vê os dois juntos (não chega o "API em" sem o código)
    const codigo = codigoDePrimeiroAcesso();
    console.log(
      [
        `Estoque TI — API em http://localhost:${port}`,
        ...(codigo
          ? [
              `Primeiro acesso: nenhum usuário cadastrado. Código de configuração: ${codigo}`,
              `  (pedido só ao criar a primeira conta de outro aparelho; em http://localhost:${port} não precisa)`,
            ]
          : []),
      ].join('\n')
    );
    backup.agendarBackups();
    const extra = process.env.BACKUP_DIR ? ` e em ${process.env.BACKUP_DIR}` : '';
    console.log(`Backup automático: em ${backup.statusBackup().pasta}${extra} (1 min após iniciar e a cada 24 h).`);
  } catch (err) {
    console.error('Não consegui iniciar o Estoque TI:', err);
    encerrar(1, 'falha ao iniciar');
  }
});
