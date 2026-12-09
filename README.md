# Controle de Estoque TI

Aplicação web interna para a equipe da SERTI fazer o **levantamento de materiais** (o que existe,
quantos de cada, em que estado e onde) e, depois, controlar o estoque no dia a dia: entradas e
saídas, estoque mínimo, reposição, **empréstimos** (com busca de estudantes e professores no Active
Directory), relatórios, impressão da lista de faltas e planilha `.xlsx`.

Implementação do design criado no Claude Design (bundle original em `project/` e transcrito
em `chats/`).

## Stack

- **Front-end:** React 18 + TypeScript + Vite (fontes Open Sans e JetBrains Mono empacotadas — funciona sem internet). Cores no padrão dos Institutos Federais (verde #32A041, vermelho #C8191E)
- **Back-end:** Node.js + Express + SQLite (`better-sqlite3`), sessões por cookie
- **Planilha:** `exceljs` (JavaScript puro, não compila nada)
- **Active Directory:** `ldapts` (JavaScript puro; exige **Node 22 ou mais novo**)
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

No primeiro acesso, o app pede para criar o primeiro usuário (nome + senha de pelo menos
6 caracteres). Depois disso o auto-cadastro fecha: as contas das outras pessoas são criadas
por quem já tem acesso, em **Membros da equipe** (menu do usuário). Cada registro fica no
histórico com o nome de quem fez.

**Primeiro acesso de outro aparelho:** por segurança, a primeira conta só é criada sem código na
própria máquina do servidor (`http://localhost:3001`). De outro aparelho, a tela pede o
**código de configuração** de 6 dígitos que aparece na janela do servidor ao iniciar sem usuários
(linha "Primeiro acesso: nenhum usuário cadastrado. Código de configuração: …").

### Dados de demonstração

```bash
npm run seed             # carrega 25 itens e 4 empréstimos de exemplo (só se o banco estiver vazio)
npm run seed -- --force  # apaga movimentações, levantamentos, empréstimos e itens e recarrega os exemplos
```

## Atualizar com segurança

1. **Pare o app** (feche a janela do servidor ou tecle `Ctrl+C` nela). No Windows, o `npm install`
   falha com `EPERM` se o app estiver rodando.
2. Atualize e reconstrua:

   ```bash
   git pull
   npm install
   npm run build
   npm start
   ```

3. Ao iniciar, o servidor atualiza o banco sozinho quando precisa. **Antes** de mexer, ele grava
   uma cópia completa em `data/estoque-antes-v1-AAAAMMDD-HHmmss.db` (aparece no console:
   "Backup antes da migração v1: …"). A atualização só roda uma vez; nas próximas partidas nada
   acontece.
4. Para voltar ao estado anterior: pare o app, guarde o `data/estoque.db` atual em outro lugar,
   apague `data/estoque.db-wal` e `data/estoque.db-shm` (se existirem) e renomeie o backup para
   `data/estoque.db`.

Dica: copie a pasta `data/` inteira (com o app parado) para um pendrive ou rede de vez em quando.
Ela inclui o banco, as planilhas guardadas e as fotos (`data/fotos/`).

### Avisos esperados do `npm install`

- 5 avisos `npm warn deprecated` (`fstream`, `glob`, `inflight`, `lodash.isequal`, `rimraf`):
  vêm de dependências internas do `exceljs` e **não são problema**.
- O resumo pode listar "vulnerabilities" de ferramentas de desenvolvimento (Vite, concurrently)
  e de dependências do Express. Para um app de rede interna, não é motivo para pânico.
- **Nunca rode `npm audit fix --force`**: ele troca versões de forma incompatível (por exemplo, o
  Vite e o `exceljs`, que está fixado em `4.4.0` com o `uuid` forçado em `11.1.1` no
  `package.json`) e pode quebrar o build ou a planilha.

## Acesso pelo celular

O app roda numa máquina fixa da SERTI e os celulares acessam pela rede interna (Wi-Fi ou cabo da
mesma rede). Cada pessoa entra com o próprio login.

1. Na máquina do servidor, abra o Prompt de Comando e rode `ipconfig`. Anote o
   **Endereço IPv4** do adaptador em uso (ex.: `192.168.0.25`).
2. No celular, abra o navegador em `http://192.168.0.25:3001` (troque pelo IP anotado).
3. Se não abrir, libere a porta 3001 no Firewall do Windows. Abra o Prompt de Comando **como
   administrador** e rode:

   ```
   netsh advfirewall firewall add rule name="Estoque TI" dir=in action=allow protocol=TCP localport=3001
   ```

4. O IP pode mudar quando a máquina reinicia. Se possível, peça à equipe de rede uma reserva de
   IP (DHCP) para a máquina do servidor.

O servidor já escuta em todas as interfaces e o login funciona em HTTP. Para usar outra porta,
defina `PORT` (ex.: `set PORT=8080` antes do `npm start`) e libere essa porta no firewall.

### Fuso horário

Prazos dos empréstimos ("vence hoje", atrasos) e datas da planilha usam o fuso de **Mato Grosso do
Sul** (`America/Campo_Grande`, UTC−4), qualquer que seja o fuso da máquina (uma VM costuma vir em
UTC). Para outro campus, defina a variável `TZ` antes de iniciar, por exemplo
`set TZ=America/Sao_Paulo` (Windows) ou `TZ=America/Cuiaba npm start` (Linux). Mantenha o relógio
da máquina certo (sincronizado com o servidor do domínio).

### Acesso e senhas

- **Sessão:** cada aparelho fica conectado até **30 dias sem uso** ou **180 dias** desde o login;
  depois pede a senha de novo. Trocar a própria senha desconecta os outros aparelhos da pessoa.
- **Senha errada:** depois de **5 tentativas erradas** (no mesmo aparelho ou no mesmo nome), o
  login espera: "Muitas tentativas. Tente de novo em 1 min". A espera dobra a cada novo erro
  (até 1 hora) e zera quando a senha certa é digitada.
- **Redefinir a senha de um colega** (Membros da equipe) pede também a **sua** senha. Fica
  registrado quem redefiniu e quando (aparece na lista de membros), as sessões do colega caem e, no
  próximo login, ele vê o aviso "Sua senha foi redefinida por Ana em 09/12". A lista também mostra
  quem criou cada conta.

## Como fazer o levantamento

O levantamento conta tudo **do zero**: ao iniciar, as quantidades vão para zero e cada registro
soma de novo. Os valores anteriores ficam guardados no histórico e aparecem na planilha
("Antes × contado").

1. **Prepare:** crie o acesso de cada pessoa em *Membros da equipe* e combine nomes curtos de
   locais (ex.: `SERTI · Almoxarifado · Armário A`, `SERTI · Bancada`,
   `SERTI · Separados p/ defeito`). Se for contar em lugar sem rede, imprima a folha de
   levantamento em branco.
2. **Inicie:** na tela Estoque (ou em Relatórios → Levantamentos), toque em
   **Iniciar levantamento** e confirme o título.
3. **Divida:** cada pessoa fica com um local ou com algumas categorias, no próprio celular.
4. **Registre** cada tipo de material com ele na mão: **Registrar item** → nome (o app sugere
   nomes padronizados e avisa se o item já existe — aí é só somar), quantos **em condições de
   uso**, **com defeito** e **para descarte**, o local e, se quiser, a conservação
   (Novo / Bom / Regular / Ruim), uma observação (ex.: "2 com scroll falhando") e uma **foto**
   (o celular oferece câmera ou galeria).
   **Salvar e próximo** mantém categoria, local e conservação.
5. **Computadores e monitores:** um item por modelo (ex.: `Desktop Dell OptiPlex 3080 — i5/8GB/SSD 256`)
   e, em **Patrimônios**, uma linha por bem: `TOMBO | SN série | observação`
   (ex.: `4521 | SN 8H2K9 | defeito: não liga`). O app avisa quando o número de tombos não bate
   com a quantidade ou quando um tombo aparece em dois itens.
6. **Acompanhe** em *Andamento* (por categoria, local e pessoa). Errou um registro? Abra o item e
   use **Alterar situação** para corrigir os números.
7. **Encerre:** **Encerrar** mostra o resumo; ao confirmar, o resumo e a planilha `.xlsx` ficam
   guardados no servidor (`data/levantamentos/`) e podem ser baixados de novo depois.

**E o que está emprestado?** Não é zerado nem precisa ser contado: continua no total como
**Emprestado** (no Andamento, no resumo e na planilha, que batem entre si). Na aba "Antes × contado",
o "antes" inclui o que estava emprestado na abertura, e um item só é **não encontrado** quando não
sobrou nenhuma unidade aqui (em uso, defeito ou descarte), mesmo que ainda tenha unidade emprestada.
8. **Entregue:** envie a planilha à gestora; a aba **Defeito e descarte** vai para o setor de
   patrimônio, que preenche classificação, destino e nº do laudo nas listas suspensas.

Durante o levantamento, as entradas e saídas do dia a dia (+/−) continuam funcionando.

## Planilha (.xlsx)

- **Relatórios → Baixar planilha (.xlsx):** posição atual do estoque.
- **Levantamento → Baixar planilha:** com o levantamento aberto, gera na hora; depois de
  encerrado, baixa a cópia guardada no encerramento.

Abas: Resumo · Inventário · Defeito e descarte · Reposição · Registros do levantamento ·
Antes × contado (as duas últimas só na planilha do levantamento). As listas suspensas da aba
*Defeito e descarte* vêm de `server/vocab.js`: para ajustá-las à norma do órgão, edite o arquivo e
reinicie o servidor (não precisa de build).

## Empréstimos

Menu **Empréstimos** (no celular, a segunda aba; o botão do meio vira **Emprestar**).

1. **Novo empréstimo** → digite o nome, login ou matrícula: o app procura no **Active Directory**
   (e nas pessoas que já pegaram algo). Sem AD, dá para cadastrar a pessoa à mão.
2. Se for **estudante**, dá para vincular um(a) **professor(a) responsável** (opcional): a busca
   mostra só professores do AD, ou digite o nome de quem não está no AD. Também dá para vincular,
   trocar ou tirar depois, no detalhe do empréstimo. O(a) responsável aparece no termo (com linha
   de assinatura), na lista, na planilha e recebe **cópia** dos e-mails de cobrança.
3. Escolha os itens (quantidade e, se quiser, os tombos que saíram), o **prazo** (Hoje, Amanhã,
   3 dias, 1 semana, 15 dias, 30 dias ou uma data) e a finalidade.
4. Imprima o **termo de responsabilidade** (botão *Termo*) para a pessoa assinar.

O que sai fica na coluna **Emprestado** do item (não some do estoque: o total continua contando) e
o detalhe do item mostra **com quem está**. O mesmo item pode aparecer em mais de uma linha (ex.: uma
por tombo): as quantidades somam. Estados: **Em dia**, **Vence hoje**, **Atrasado**
(com quantos dias), **Devolvido**, **Devolvido com ocorrência** e **Cancelado**.

- **Registrar devolução:** por item, quanto voltou **bom**, **com defeito** (vai para *com defeito*)
  ou **não voltou / perdido** (sai do estoque). Aceita devolução parcial; com defeito, pede a
  observação. Atalho **Tudo voltou em ordem**.
- **Renovar** muda o prazo; **Cancelar** (registrado por engano) devolve tudo ao estoque.
- **Cobrar:** e-mail para a pessoa, ou **Cobrar atrasados** (um e-mail com todos em cópia oculta).
  Estudante sem e-mail com professor(a) responsável: o botão vira **E-mail ao(à) professor(a)**.
  A cobrança e as anotações ficam no histórico do empréstimo.
- A planilha ganha a aba **Empréstimos** e a coluna **Emprestado** no Resumo e no Inventário.

### Configurar o Active Directory

Menu do usuário → **Active Directory**:

| Campo | Exemplo |
|---|---|
| Servidor | `ldap://dc01.escola.local:389` ou `ldaps://dc01.escola.local:636` |
| Base de busca (Base DN) | `DC=escola,DC=local` (ou só a OU das pessoas) |
| Conta de serviço | `estoque-leitura@escola.local` ou o DN completo — basta permissão de **leitura** |
| Senha da conta de serviço | fica só no servidor (no banco) e nunca volta para o navegador |
| Quem é estudante / professor(a) | nomes de grupos ou OUs, separados por `;` (ex.: `GG-Alunos; Alunos`). Basta aparecer no DN ou nos grupos da pessoa. Quem não é nenhum dos dois aparece como funcionário(a) |
| Atributo da matrícula / turma | padrão `employeeID` e `department`; sem turma, usa o nome da primeira OU (`OU=3A` → `3A`) |

**Salvar e testar** conecta e mostra alguns nomes de exemplo. Contas desativadas não aparecem.

- **Prefira `ldaps://`** (porta 636). Com `ldap://` a tela avisa que a senha da conta de serviço
  trafega sem criptografia na rede.
- **Ao trocar o servidor ou a conta de serviço, digite a senha de novo:** salvar sem ela apaga a
  senha guardada (ela nunca é enviada a um endereço novo). A tela mostra quem fez a última alteração.
- Com a senha em `AD_BIND_PASSWORD`, o servidor e a conta ficam travados na tela (defina também
  `AD_URL` e `AD_BIND_DN` no servidor para trocá-los).
Também dá para configurar por variáveis de ambiente (têm prioridade sobre a tela): `AD_URL`,
`AD_BASE_DN`, `AD_BIND_DN`, `AD_BIND_PASSWORD`, `AD_ESTUDANTES`, `AD_PROFESSORES`,
`AD_ATTR_MATRICULA`, `AD_ATTR_SETOR`, `AD_IGNORAR_CERTIFICADO=1`.

## Funcionalidades

- **Visual:** tema claro por padrão e escuro automático (segue o sistema; dá para fixar em
  *Tema* no menu do usuário). No computador, menu lateral com **Registrar item** sempre à mão; no
  celular e tablet, barra de abas embaixo com o botão **Registrar** no meio, ao alcance do polegar
- **Desfazer:** depois de um registro, um +/−, uma mudança de situação ou uma ação em lote, o aviso
  embaixo tem o botão **Desfazer** (vale por 10 minutos, só para quem fez e se ninguém mexeu no item
  depois). Desfazer um item recém-cadastrado apaga o item
- **Ver do seu jeito:** lista ou **grade com fotos**; **agrupar por local** (um armário de cada vez,
  com o total de cada um) ou por categoria. No celular, o botão de filtros abre **Ordenar e filtrar**
- **Seleção e ações em lote:** botão **Selecionar** (ou segure o dedo num item, no celular) → mudar
  local, mudar categoria, marcar para reposição, mandar para descarte ou imprimir etiquetas
- **Ler código:** botão com o ícone de código de barras ao lado da busca → **fotografe** o código de
  barras, o QR ou o nº de série (ou digite). Acha o item pelos patrimônios. É foto e não câmera ao
  vivo porque o navegador só libera a câmera ao vivo em HTTPS, e o app roda em `http://IP` na rede
- **Etiquetas com QR e/ou código de barras:** em Relatórios (**Etiquetas**), no detalhe do item
  (**Etiqueta**) ou na seleção. Escolha **QR**, **Barras** (Code 128) ou **QR + barras**. O código de
  barras traz `ITEM-<nº>` (itens) ou `LOCAL-<NOME SEM ACENTO>` (locais) e é lido por leitor USB tipo
  "pistola" (ele digita na busca e aperta Enter: o app abre o item / filtra o local) ou pelo botão
  de ler código. Tombo ou nº de série inteiro + Enter na busca também abre o item. Etiqueta de item: o QR abre o item. Etiqueta de local (prateleira/armário): o QR abre o
  app filtrado no local e o próximo registro já vem com ele. Funciona com a **câmera comum** do
  celular. Ao imprimir na própria máquina do servidor, o app troca `localhost` pelo IP da rede
- **Animações:** painéis sobem e descem (arraste para baixo para fechar no celular), o número pula
  ao apertar −/+, o item alterado pisca de leve, esqueleto enquanto carrega. Quem ativa "reduzir
  movimento" no celular/computador fica sem animações
- **Estoque (tela principal):** resumo no topo (tipos de item, unidades por situação, em falta), busca instantânea (atalho `/`), filtro por categoria,
  filtro "Somente em falta", ordenação por nome/categoria/quantidade, botões **+**/**−**
  na linha, popover de ajuste (aceita `+50`, `-5` ou valor absoluto, com observação),
  itens abaixo do mínimo destacados com badge **EM FALTA**
- **Três quantidades por item:** em condições de uso, com defeito e para descarte, mais
  conservação, local, patrimônios (tombos) e "precisa de reposição/substituição"
- **Levantamento:** iniciar, registrar (soma), andamento, encerrar com resumo e planilha guardada
- **Foto do item:** tirada na hora pelo celular ou escolhida da galeria, no registro ou no detalhe do
  item (trocar/remover). O aparelho reduz a imagem antes de enviar (~300 KB); a lista mostra a
  miniatura e o detalhe amplia em tela cheia
- **Celular:** lista com foto (ou ícone da categoria), selos e botões −/+ grandes para o dedo (< 700px)
- **Detalhe:** drawer com dados cadastrais editáveis e histórico de movimentações (cada edição
  fica registrada com a diferença). Com alteração não salva, a barra **Salvar alterações** fica
  fixa embaixo; tocar fora não fecha, e Esc, ✕, abrir outro item ou ler um código perguntam
  antes de descartar ("Descartar alterações em Nome, Observação?")
- **Esc** fecha só o painel de cima (ex.: o Devolver aberto sobre o detalhe do empréstimo)
- **Relatórios:** período 7/30 dias ou tudo, cards de entradas/saídas/em falta/itens,
  saídas por categoria, itens mais movimentados, lista de movimentações
- **Impressão:** "Solicitação de reposição de estoque" em papel branco com colunas
  Em estoque / Mínimo / Repor (mín.) e coluna "Qtde sugerida" em branco para preencher à mão
- **Equipe:** membros da equipe, troca e redefinição de senha, nome do setor (padrão "SERTI")

## Estrutura

```
server/   API Express + SQLite
          index.js, tz.js (fuso), routes.js, auth.js (senhas, sessões, limite de tentativas),
          db.js (banco e migrações), model.js,
          levantamento.js, emprestimos.js, ad.js (Active Directory), export.js (planilha),
          normalize.js, vocab.js, seed.js
src/      Front-end React (components/, App.tsx, styles.css)
project/  Protótipo original do Claude Design (referência de design)
chats/    Transcrição da conversa de design (decisões e iterações)
data/     Criada em runtime, fora do git:
            estoque.db                      banco
            estoque-antes-v1-*.db           backup automático antes da migração
            levantamentos/*.xlsx            planilhas guardadas no encerramento
            fotos/<id>.jpg, <id>-mini.jpg   fotos dos itens
```

Variáveis de ambiente: `PORT` (padrão 3001), `DATA_DIR` (padrão `./data`), `TZ` (padrão
`America/Campo_Grande`) e as do Active Directory (`AD_*`).
