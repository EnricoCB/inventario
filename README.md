# Controle de Estoque TI

Aplicação web interna para a equipe do setor de TI controlar o estoque: cadastro de itens,
quantidade de cada um, entradas e saídas — com relatórios e impressão da lista de faltas
para a gestora.

Implementação do design criado no Claude Design (bundle original em `project/` e transcrito
em `chats/`).

## Stack

- **Front-end:** React 18 + TypeScript + Vite (fontes Inter e JetBrains Mono empacotadas — funciona sem internet)
- **Back-end:** Node.js + Express + SQLite (`better-sqlite3`), sessões por cookie
- **Dados compartilhados:** todos os usuários veem o mesmo estoque (banco em `data/estoque.db`)

## Como rodar

```bash
npm install

# Desenvolvimento (API na porta 3001 + Vite na 5173, com proxy /api)
npm run dev

# Produção (build + servidor único na porta 3001)
npm run build
npm start
```

Na primeira vez, o app pede para criar o primeiro usuário (login simples: nome + senha).
Cada entrada/saída fica registrada no histórico com quem fez.

### Dados de demonstração

```bash
npm run seed             # carrega 16 itens de exemplo (só se o banco estiver vazio)
npm run seed -- --force  # apaga itens/movimentações e recarrega os exemplos
```

## Funcionalidades

- **Estoque (tela principal):** busca instantânea (atalho `/`), filtro por categoria,
  filtro "Somente em falta", ordenação por nome/categoria/quantidade, botões **+**/**−**
  na linha, popover de ajuste (aceita `+50`, `-5` ou valor absoluto, com observação),
  itens abaixo do mínimo destacados com badge **EM FALTA**
- **Mobile:** as linhas viram cards compactos com botões grandes para o dedo (< 700px)
- **Cadastro:** modal "Novo item" com "Salvar e cadastrar outro"
- **Detalhe:** drawer com dados cadastrais editáveis e histórico de movimentações
- **Relatórios:** período 7/30 dias ou tudo, cards de entradas/saídas/em falta/itens,
  saídas por categoria, itens mais movimentados, lista de movimentações
- **Impressão:** "Solicitação de reposição de estoque" em papel branco com colunas
  Em estoque / Mínimo / Repor (mín.) e coluna "Qtde sugerida" em branco para preencher
  à mão — pelo botão nos Relatórios ou pela faixa vermelha do filtro "Somente em falta"

## Estrutura

```
server/   API Express + SQLite (index.js, routes.js, auth.js, db.js, seed.js)
src/      Front-end React (components/, App.tsx, styles.css)
project/  Protótipo original do Claude Design (referência de design)
chats/    Transcrição da conversa de design (decisões e iterações)
data/     Banco SQLite (criado em runtime, fora do git)
```

Variáveis de ambiente: `PORT` (padrão 3001), `DATA_DIR` (padrão `./data`).
