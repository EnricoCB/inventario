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

Para deixar rodando de vez numa máquina (inicia com o Windows/Linux e volta sozinho se cair), veja
[Instalar na máquina virtual](#instalar-na-máquina-virtual).

No primeiro acesso, o app pede para criar o primeiro usuário (nome + senha de pelo menos
6 caracteres), que é o **administrador**. Depois disso o auto-cadastro fecha: as contas das outras
pessoas são criadas pelo administrador, em **Membros da equipe** (menu do usuário), já com o
[perfil de acesso](#perfis-de-acesso). Cada registro fica no histórico com o nome de quem fez.

**Primeiro acesso de outro aparelho:** por segurança, a primeira conta só é criada sem código na
própria máquina do servidor (`http://localhost:3001`). De outro aparelho, a tela pede o
**código de configuração** de 6 dígitos que aparece na janela do servidor ao iniciar sem usuários
(linha "Primeiro acesso: nenhum usuário cadastrado. Código de configuração: …").

### Dados de demonstração

```bash
npm run seed    # carrega 25 itens, 4 empréstimos e 2 kits de exemplo — só num banco VAZIO; com dados, só avisa
```

Recarregar os exemplos por cima de um banco com dados **apaga tudo** (itens, movimentações,
levantamentos, empréstimos, kits, relação de bens e fotos) e só serve para máquina de teste. Por isso `--force` sozinho não
faz nada além de explicar; é preciso `npm run seed -- --force --sim-apagar-tudo`, e mesmo assim o seed
grava antes um backup completo (banco + fotos) em `data/backups/antes-do-seed-AAAAMMDD-HHmmss.db` e
`…-fotos/` e diz onde ficou.

## Atualizar com segurança

1. **Pare o app**: `Ctrl+C` na janela do servidor, ou `Stop-ScheduledTask -TaskName "Estoque TI"`
   (Windows, como administrador) / `sudo systemctl stop estoque` (Linux) se ele roda sozinho. No
   Windows, o `npm install` falha com `EPERM` se o app estiver rodando. Ao parar, o app consolida o
   banco num arquivo só (`estoque.db`).
2. Atualize e reconstrua:

   ```bash
   git pull
   npm install
   npm run build
   ```

   e inicie de novo (`npm start`, `Start-ScheduledTask -TaskName "Estoque TI"` ou
   `sudo systemctl start estoque`).

3. Ao iniciar, o servidor atualiza o banco sozinho quando precisa. **Antes** de mexer, ele grava
   uma cópia completa em `data/estoque-antes-v1-AAAAMMDD-HHmmss.db` (aparece no console:
   "Backup antes da migração v1: …"). A atualização só roda uma vez; nas próximas partidas nada
   acontece.
4. Para voltar ao estado anterior, siga [Restaurar um backup](#restaurar-um-backup) usando esse
   arquivo `estoque-antes-v1-….db` (ou o backup diário de antes da atualização).
5. Atualizou com um **levantamento aberto**? Pode continuar contando: o app refaz sozinho o que estava
   emprestado na abertura, e o "Antes × contado" da planilha continua certo (aparece no console:
   "Levantamento aberto durante a atualização…").

Personalizou as listas da planilha? Elas ficam em `data/vocab.json`, fora do git: o `git pull` não
mexe nelas (veja [Planilha](#planilha-xlsx)).

### Avisos esperados do `npm install`

- 5 avisos `npm warn deprecated` (`fstream`, `glob`, `inflight`, `lodash.isequal`, `rimraf`):
  vêm de dependências internas do `exceljs` e **não são problema**.
- O resumo pode listar "vulnerabilities" de ferramentas de desenvolvimento (Vite, concurrently)
  e de dependências do Express. Para um app de rede interna, não é motivo para pânico.
- **Nunca rode `npm audit fix --force`**: ele troca versões de forma incompatível (por exemplo, o
  Vite e o `exceljs`, que está fixado em `4.4.0` com o `uuid` forçado em `11.1.1` no
  `package.json`) e pode quebrar o build ou a planilha.

## Instalar na máquina virtual

O app fica numa máquina (ou VM) da rede interna, ligada o tempo todo. Ele precisa **iniciar sozinho**
quando a máquina reinicia (o Windows Update reinicia todo mês) e **voltar sozinho** se cair. Os
scripts em `scripts/` cuidam disso.

### Windows (Tarefa Agendada)

1. Instale o **Node.js 22 LTS** (ou mais novo) pelo instalador `.msi` de nodejs.org, com as opções
   padrão (ele entra no PATH de todos os usuários).
2. Ponha o app numa pasta fora do perfil do usuário, ex.: `C:\estoque-ti` (`git clone` ou zip).
3. No Prompt de Comando, nessa pasta: `npm install` e depois `npm run build`.
4. Teste à mão: `scripts\windows\iniciar-estoque.cmd` e abra `http://localhost:3001` (crie a primeira
   conta). Pare com `Ctrl+C`.
5. Opcional — configurações desta máquina (porta, pasta extra de backup, pasta dos dados): copie
   `scripts\windows\config.exemplo.cmd` para `scripts\windows\config.cmd` e edite. O `config.cmd`
   fica fora do git.
6. Abra o **PowerShell como administrador** (botão direito → Executar como administrador) e rode:

   ```
   cd C:\estoque-ti
   powershell -ExecutionPolicy Bypass -File scripts\windows\instalar-tarefa.ps1
   ```

   Ele registra a tarefa **Estoque TI** (inicia com o Windows, **sem ninguém logado**, como SYSTEM;
   reinicia se cair; sem limite de tempo), libera a porta 3001 no firewall (redes de domínio e
   particulares) e já inicia o app. Outra porta: `… instalar-tarefa.ps1 -Porta 8080`.
7. Reinicie a máquina e confira que `http://IP:3001` abre sem ninguém entrar no Windows.

- Parar / iniciar: `Stop-ScheduledTask -TaskName "Estoque TI"` / `Start-ScheduledTask -TaskName "Estoque TI"`.
- Remover a tarefa e a regra do firewall: `scripts\windows\desinstalar-tarefa.ps1` (os dados ficam).
- O `iniciar-estoque.cmd` reinicia o Node 5 s depois de uma queda (60 s depois de 5 quedas seguidas,
  ex.: porta ocupada por outra cópia aberta à mão).

### Linux (systemd)

```bash
# Node 22+ (Debian/Ubuntu)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
# usuário próprio e a pasta do app
sudo useradd --system --home /opt/estoque-ti --shell /usr/sbin/nologin estoque
sudo git clone <endereço do repositório> /opt/estoque-ti
sudo chown -R estoque:estoque /opt/estoque-ti
cd /opt/estoque-ti && sudo -u estoque npm install && sudo -u estoque npm run build
# serviço (ajuste User/WorkingDirectory no arquivo se usar outro caminho)
sudo cp scripts/linux/estoque.service /etc/systemd/system/estoque.service
sudo systemctl daemon-reload && sudo systemctl enable --now estoque
sudo ufw allow 3001/tcp        # se o firewall ufw estiver ativo
```

- Situação e registros: `systemctl status estoque` e `journalctl -u estoque -f` (também em `data/logs/`).
  O código de primeiro acesso aparece lá: `journalctl -u estoque | grep "Código de configuração"`.
- Variáveis desta máquina (`BACKUP_DIR`, `PORT`, `AD_*`): em `/etc/default/estoque`, uma por linha
  (ex.: `BACKUP_DIR=/mnt/backup/estoque`), e `sudo systemctl restart estoque`.
- Relógio certo: `timedatectl set-ntp true`.

### IP fixo

Os celulares acessam pelo IP da máquina, então ele não pode mudar. O melhor é pedir à equipe de rede
uma **reserva de DHCP** para o endereço MAC da máquina/VM. Sem isso, configure IP fixo na própria
máquina (Windows: Configurações → Rede → Ethernet → Atribuição de IP → Manual; Linux: netplan ou
NetworkManager). Mantenha o relógio sincronizado com o domínio (`w32tm /resync` no Windows).

## Backup automático

Com o app rodando, **1 minuto depois de iniciar e depois a cada 24 h**, o banco é copiado para
`data/backups/estoque-AAAA-MM-DD.db` (cópia consistente, feita com o app no ar). Ficam os **14
backups diários** mais recentes e o **primeiro de cada mês** dos últimos **12 meses**; os mais antigos
são apagados sozinhos. Cada backup é um arquivo único, conferido pelo SQLite antes de substituir o do
dia.

**Copie também para outro lugar** — um backup no mesmo disco não salva de um disco queimado ou de uma
VM apagada. Defina `BACKUP_DIR` (no `config.cmd` do Windows ou no `/etc/default/estoque` do Linux)
com uma pasta de rede (`\\servidor\backup\estoque`) ou outro disco (`D:\backup-estoque`). A cada
backup, vão para lá o banco do dia (mesma regra de 14 + 12) e, só o que é novo ou mudou, as pastas
`fotos/` e `levantamentos/`. Pasta de rede no Windows: a tarefa roda como SYSTEM, que entra na rede
como a conta do computador (`DOMÍNIO\NOMEDAMAQUINA$`); dê a ela permissão de **Modificar** na pasta.

O backup **não leva segredos**: as sessões abertas e a senha da conta de serviço do AD ficam de fora
(quem lê a pasta de backup não entra no app nem leva a senha do domínio). Também no banco em uso as
sessões ficam guardadas só como "impressão digital" (hash), que não serve para entrar.

Na tela: menu do usuário → **Backup** mostra o último backup, o próximo, onde ficam e o botão **Fazer
backup agora**. Se um backup falhar (disco cheio, pasta de rede fora do ar) ou estiver atrasado há mais
de 2 dias, o avatar ganha um ponto vermelho e o item Backup mostra **Atenção** com o motivo. A falha
fica no log e não derruba o app.

### Restaurar um backup

1. **Pare o app** (`Ctrl+C`, `Stop-ScheduledTask -TaskName "Estoque TI"` ou `sudo systemctl stop estoque`).
   Ao parar, o banco é consolidado.
2. Na pasta `data/`, **mova** `estoque.db` — junto com `estoque.db-wal` e `estoque.db-shm`, se
   existirem — para uma pasta de guarda. Não apague o `-wal` sozinho: ele faz parte do banco atual.
3. Copie o backup escolhido (`data/backups/estoque-AAAA-MM-DD.db`, ou o da pasta `BACKUP_DIR`) para
   `data/estoque.db`.
4. Perdeu fotos ou planilhas? Copie `fotos/` e `levantamentos/` da pasta `BACKUP_DIR` para `data/`.
5. Inicie o app e confira. Todos precisam **entrar de novo** (o backup não leva as sessões) e, se a
   senha do AD foi salva pela tela, digite-a de novo em **Active Directory** (o backup não leva a senha).

## Registros (logs)

Tudo o que o servidor escreve na janela também vai para `data/logs/servidor-AAAA-MM.log`, com data e
hora (um arquivo por mês; ficam 12 meses). Lá aparecem backups, erros, alterações do AD, senhas
redefinidas e o código de primeiro acesso. Um erro inesperado é registrado e o servidor se encerra
de forma limpa para a tarefa/serviço reiniciá-lo.

Se aparecer **"A porta 3001 já está em uso — o Estoque TI já está aberto em outra janela?"**, já há
uma cópia rodando (a tarefa, por exemplo). Feche a outra ou use outra porta (`PORT=3002`).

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

### Perfis de acesso

Cada membro tem um perfil, escolhido pelo administrador ao criar o acesso (padrão: Técnico) e que pode
ser mudado depois em **Membros da equipe**. O perfil vale na hora, também em quem já está conectado.

| Perfil | Pode |
|---|---|
| **Administrador** | Tudo: criar membros, mudar perfil, redefinir senha, desativar/reativar, Active Directory, nome do setor, regras de empréstimo (e liberar empréstimo para quem tem atraso, na regra "bloquear"), backup e toda a operação |
| **Técnico** | Toda a operação: estoque, cadastro do item, ações em lote, iniciar/encerrar levantamento, emprestar, devolver, cancelar empréstimo, criar/editar/excluir kits de empréstimo, juntar cadastros duplicados de pessoas, [importar a relação de bens](#conferir-com-a-relação-de-bens-suap-ou-planilha) e backup manual |
| **Bolsista/estagiário** | Registrar item e contagem, +/−, alterar situação, foto, local, conservação e observação; emprestar (inclusive com kit), devolver, renovar, anotar/cobrar, vincular professor(a); desfazer o que ele mesmo fez. **Não**: editar nome, categoria, mínimo, unidade, patrimônios ou reposição, ações em lote, levantamento (iniciar/encerrar), criar ou mudar kits, cancelar empréstimo (só o **Desfazer** logo depois de registrar) |
| **Só consulta** | Ver estoque, empréstimos, relatórios, histórico e a conferência com a relação de bens, baixar planilhas e imprimir (lista, etiquetas, termo). Não altera nada |
| **Balcão (autoatendimento)** | Conta para o computador onde os **alunos registram o próprio empréstimo**. A tela mostra só "Novo empréstimo": buscar o nome, escolher os itens (ou ler a etiqueta), o prazo e confirmar. **Não**: ver estoque, lista de empréstimos, histórico de pessoas, relatórios ou equipe, trocar a senha, devolver, renovar ou cancelar. Quem tem empréstimo atrasado **não consegue** pegar outro por ali (vai à equipe), qualquer que seja a regra de pendência |

**Computador de autoatendimento:** em Membros da equipe, crie uma conta (ex.: "Balcão") com o perfil
**Balcão (autoatendimento)** e entre com ela uma vez naquele computador. A sessão fica aberta (30 dias
sem uso / 180 dias); os alunos só veem a tela de empréstimo. O formulário esquecido aberto é descartado
depois de 3 minutos sem uso, e a confirmação volta sozinha à tela inicial. Os empréstimos ficam com
"Balcão" como quem registrou. "Sair" (canto de cima) pede confirmação; para voltar, alguém da equipe
digita a senha.

Os botões que o perfil não usa somem ou ficam travados, com o motivo ("Seu perfil (Bolsista/estagiário)
não pode fazer ações em lote."). Quem decide é o servidor: a mesma regra vale para qualquer acesso
direto à API. O menu do usuário mostra o perfil de quem está conectado.

- **Desativar membro** (quando termina a bolsa ou alguém sai da equipe): Membros da equipe →
  **Desativar**. A pessoa sai na hora de todos os aparelhos e, ao tentar entrar, vê "Acesso desativado.
  Fale com o administrador." O nome continua no histórico. **Reativar acesso** devolve a conta, com a
  mesma senha e o mesmo perfil.
- Ninguém muda o próprio perfil nem se desativa, e sempre sobra pelo menos um administrador ativo.
  Para trocar de administrador, promova a outra pessoa primeiro.
- **Ao atualizar** de uma versão sem perfis, o usuário mais antigo (o primeiro criado) vira
  Administrador e os demais, Técnico (aparece no console: "Perfis de acesso: …"). Depois, ajuste os
  perfis em Membros da equipe.

### Fuso horário

Prazos dos empréstimos ("vence hoje", atrasos) e datas da planilha usam o fuso de **Mato Grosso do
Sul** (`America/Campo_Grande`, UTC−4), qualquer que seja o fuso da máquina (uma VM costuma vir em
UTC). Para outro campus, defina a variável `TZ` antes de iniciar, por exemplo
`set TZ=America/Sao_Paulo` (Windows) ou `TZ=America/Cuiaba npm start` (Linux). Mantenha o relógio
da máquina certo (sincronizado com o servidor do domínio).

### Acesso e senhas

- **Sessão:** cada aparelho fica conectado até **30 dias sem uso** ou **180 dias** desde o login;
  depois pede a senha de novo. Trocar a própria senha desconecta os outros aparelhos da pessoa.
- **Senha errada:** depois de **5 tentativas erradas da mesma conta no mesmo aparelho**, o login
  daquele aparelho para aquela conta espera: "Muitas tentativas. Tente de novo em 1 min". A espera
  dobra a cada novo erro (até 1 hora) e zera quando a senha certa é digitada. Tentativas feitas ao
  mesmo tempo (uma rajada) também contam: no máximo 5 senhas são conferidas. Um aparelho que erra
  **20 vezes** em contas diferentes (ou a mesma conta errada **30 vezes** a partir de aparelhos
  diferentes) espera 2 min. Chutes de outro aparelho **não trancam o dono**: na própria máquina do
  servidor (`http://localhost:3001`) o login sempre funciona.
- **Redefinir a senha de um colega** (Membros da equipe, só administrador) pede também a **sua** senha. Fica
  registrado quem redefiniu e quando (aparece na lista de membros), as sessões do colega caem e, no
  próximo login, ele vê o aviso "Sua senha foi redefinida por Ana em 09/12". A lista também mostra
  quem criou cada conta.

## Como fazer o levantamento

O levantamento conta tudo **do zero**: ao iniciar, as quantidades vão para zero e cada registro
soma de novo. Os valores anteriores ficam guardados no histórico e aparecem na planilha
("Antes × contado").

1. **Prepare:** o administrador cria o acesso de cada pessoa em *Membros da equipe* (bolsistas com
   o perfil Bolsista/estagiário: registram e contam, sem mexer no cadastro) e combinem nomes curtos de
   locais (ex.: `SERTI · Almoxarifado · Armário A`, `SERTI · Bancada`,
   `SERTI · Separados p/ defeito`). Se for contar em lugar sem rede, imprima a folha de
   levantamento em branco.
2. **Inicie** (técnico ou administrador): na tela Estoque (ou em Relatórios → Levantamentos), toque em
   **Iniciar levantamento** e confirme o título. Encerrar também é com eles.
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
   com a quantidade (a linha com "perdido"/"extraviado" na observação não conta) ou quando um tombo
   aparece em dois itens.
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

### Conferir com a relação de bens (SUAP ou planilha)

Para o inventário, a comissão cobra duas listas: o que está na carga do setor e **não foi achado**, e o
que foi achado e **não está na carga**. O app faz essa conta em **Relatórios → Relação de bens**:

1. **Exporte a relação** de bens sob responsabilidade do setor: no SUAP, a lista de bens (inventário)
   do setor, em planilha **.xlsx** ou **.csv** (o .csv do SUAP costuma vir em Latin-1 e com `;` — o app
   reconhece sozinho). Serve também uma planilha própria, com uma coluna para o tombo. `.xls` antigo e
   `.ods`: abra e salve como `.xlsx`. Até 15 MB e 50.000 linhas; o `.xlsx` também até 60 MB
   descompactado e 500 mil células (mais que isso: exporte só os bens do setor, tire colunas ou use `.csv`).
2. **Importar relação de bens** (técnico ou administrador): escolha o arquivo e confira as colunas. O app
   sugere Tombo, Descrição, Local (sala) e Estado (conservação) pelos nomes do cabeçalho (Número, Nº
   patrimônio, Tombo, Inventário…; Descrição, Material, Denominação…; Sala, Local, Ambiente, Setor…;
   Estado de conservação, Situação…), mesmo com título antes do cabeçalho, e dá para trocar cada uma. Na
   planilha com várias abas, escolha a aba. Antes de importar ele avisa quantas linhas ficam de fora (sem
   tombo) e quais tombos se repetem (vale a 1ª linha).
3. **Confira:** os números do painel também são filtros. O painel mostra as 10 primeiras linhas (5 no
   celular); **Ver todos** abre a lista inteira, com busca:
   - **Não encontrados:** na relação, sem nenhum item do app com aquele tombo — é a lista para ir procurar
     (com a sala e o que mais veio na linha do arquivo);
   - **Encontrados:** o tombo está nos Patrimônios de algum item (toque para abrir o item);
   - **Sobrando:** tombo cadastrado no app que não está na relação (bem de outro setor, tombo digitado
     errado ou bem a incluir na carga);
   - **Local diferente:** a sala da relação não bate com o local do item ("Bancada" e "SERTI · Bancada"
     contam como o mesmo);
   - **Emprestados agora:** encontrados que estão com alguém (com quem e o nº do empréstimo);
   - com levantamento aberto, **Ainda não contados**: encontrados cujo item ainda não foi registrado no
     levantamento (o emprestado fica fora dessa conta).
   O tombo é comparado sem diferença de maiúsculas, acentos, espaços, ponto de milhar e zeros à esquerda
   (`004521` = `4521`). A conferência acompanha o app: cadastrou o tombo num item, ele passa para
   Encontrados.
4. **Baixar conferência (.xlsx):** abas Resumo, Não encontrados, Sobrando, Local diferente e Encontrados.
   Com relação importada, a planilha do levantamento ganha a aba **Conferência patrimonial** (guardada no
   encerramento, como as outras).

Importar de novo **substitui** a relação; das anteriores fica só o registro (arquivo, data e quem importou).
Bolsista e só consulta veem a conferência e baixam a planilha. O texto que vem do arquivo é gravado na
planilha como texto puro: um conteúdo começando com `=`, `+`, `-` ou `@` nunca vira fórmula.

## Planilha (.xlsx)

- **Relatórios → Baixar planilha (.xlsx):** posição atual do estoque.
- **Levantamento → Baixar planilha:** com o levantamento aberto, gera na hora; depois de
  encerrado, baixa a cópia guardada no encerramento.
- **Relação de bens → Baixar conferência (.xlsx):** veja [Conferir com a relação de bens](#conferir-com-a-relação-de-bens-suap-ou-planilha).

Abas: Resumo · Inventário · Defeito e descarte · Reposição · Registros do levantamento ·
Antes × contado · Conferência patrimonial (as três últimas só na planilha do levantamento; a última,
quando há relação de bens importada).

**Listas suspensas da aba *Defeito e descarte*** (classificação, destino previsto, dados apagados):
para ajustá-las à norma do órgão, copie `server/vocab.exemplo.json` para `data/vocab.json` e edite
(pode deixar de fora a lista que não quer mudar). Vale na próxima planilha, sem reiniciar, e não se
perde ao atualizar com `git pull`. Arquivo com erro (JSON inválido, lista vazia, opção repetida): o
log diz o que corrigir e as listas padrão continuam valendo. Não edite `server/vocab.js`.

## Empréstimos

Menu **Empréstimos** (no celular, a segunda aba; o botão do meio vira **Emprestar**).

1. **Novo empréstimo** → digite o nome, login ou matrícula: o app procura no **Active Directory**
   (e nas pessoas que já pegaram algo). Sem AD, dá para cadastrar a pessoa à mão.
2. Se for **estudante**, dá para vincular um(a) **professor(a) responsável** (opcional): a busca
   mostra só professores do AD, ou digite o nome de quem não está no AD. Também dá para vincular,
   trocar ou tirar depois, no detalhe do empréstimo. O(a) responsável aparece no termo (com linha
   de assinatura), na lista, na planilha e recebe **cópia** dos e-mails de cobrança.
3. Escolha os itens (quantidade e os tombos que saíram — dá para **bipar**, veja abaixo, ou tocar num
   [kit](#kits-de-empréstimo)), o **prazo**
   (Hoje, Amanhã, 3 dias, 1 semana, 15 dias, 30 dias ou uma data) e a finalidade.
4. Imprima o **termo de responsabilidade** (botão *Termo*) para a pessoa assinar.

O que sai fica na coluna **Emprestado** do item (não some do estoque: o total continua contando) e
o detalhe do item mostra **com quem está**. O mesmo item pode aparecer em mais de uma linha (ex.: uma
por tombo): as quantidades somam. Estados: **Em dia**, **Vence hoje**, **Atrasado**
(com quantos dias), **Devolvido**, **Devolvido com ocorrência** e **Cancelado**.

- **Registrar devolução:** por item, quanto voltou **bom**, **com defeito** (vai para *com defeito*)
  ou **não voltou / perdido** (sai do estoque). Item com tombo é marcado **tombo a tombo**
  (Emprestado / Bom / Defeito / Perdido). Aceita devolução parcial; com defeito, pede a
  observação. Atalho **Tudo voltou em ordem**. Depois de ler ou marcar algo, tocar fora não fecha e
  Cancelar/✕/Esc perguntam antes de descartar (o Novo empréstimo também).
- **Renovar** muda o prazo; **Cancelar** (registrado por engano) devolve tudo ao estoque.
- **Cobrar:** e-mail para a pessoa, ou **Cobrar atrasados** (um e-mail com todos em cópia oculta).
  Estudante sem e-mail com professor(a) responsável: o botão vira **E-mail ao(à) professor(a)**.
  A cobrança e as anotações ficam no histórico do empréstimo.
- A planilha ganha a aba **Empréstimos** e a coluna **Emprestado** no Resumo e no Inventário.

### Bipar no empréstimo e na devolução (leitor USB ou foto)

O leitor USB tipo "pistola" digita o código e aperta Enter no campo que estiver com o cursor. No
celular, o botão com o ícone de código de barras ao lado do campo **fotografa** a etiqueta ou o tombo
(ou deixa digitar). Vale a etiqueta do app (`ITEM-12` ou o QR) e o **tombo** ou o **nº de série**
inteiro que está em Patrimônios (`4522`, `SN 8H2L1` ou `8H2L1`).

- **Novo empréstimo**, campo *Adicionar item*: o tombo lido entra com aquele tombo marcado (se o item
  já está na lista, marca o tombo e a quantidade vira o nº de tombos); a etiqueta do item soma +1. O
  campo limpa e continua pronto para a próxima leitura, a linha pisca e o celular vibra. Digitar o nome
  (notebook, cabo…) continua funcionando.
- **Tombos de cada item:** o que já está emprestado aparece riscado, "com Mariana", e não dá para
  marcar; o que tem defeito anotado em Patrimônios ("defeito: não liga", "tela trincada"…) aparece em
  âmbar, com o aviso ao marcar; o perdido fica travado. O **servidor recusa** o mesmo tombo para duas
  pessoas ("Tombo 5110 já está emprestado (#1, Mariana Costa)"), tombo que não está nos patrimônios do
  item e mais tombos que a quantidade.
- **Registrar devolução**, campo *Bipar o que voltou*: na primeira leitura, sai o "tudo voltou" e
  volta só o que for lido — o tombo, como **Bom**, na linha certa; a etiqueta do item, +1 bom. O resto
  continua emprestado. Ajuste o estado de cada tombo se precisar.
- **Tela Empréstimos**: bipe na busca (ou use **Ler código**). Se o tombo/item está em **um**
  empréstimo em aberto, abre a devolução dele já marcado como bom; em **vários**, a lista filtra
  ("3 empréstimos com Mouse USB — escolha"); em nenhum, avisa ("Nenhum empréstimo em aberto com 4522").
  Depois de confirmar (ou fechar), a busca volta a ter o cursor para o próximo da fila.
- **Defeito ou perda de um tombo** ficam anotados em Patrimônios do item, no mesmo formato
  (`4522 | SN 8H2L1 | defeito na devolução #12 em 09/12: tela trincada` ou
  `… | perdido no empréstimo #12 em 09/12`): o patrimônio sabe qual bem, o chip deixa de oferecer o
  perdido e o **servidor recusa** emprestar o tombo anotado como perdido (se ele foi encontrado, corrija
  a observação do patrimônio). Devolução **sem dizer o tombo** só anota quando não há dúvida de qual bem
  foi (ex.: a linha inteira perdida); com dúvida (2 tombos, 1 perdido, devolução antiga por quantidade),
  nenhum bem é anotado e o histórico diz "tombos 4522, 4523 sem identificar qual". O histórico da pessoa
  cita só o tombo perdido ou com defeito, não os que voltaram bons.
- No computador, depois de escolher a pessoa, tocar num kit, em **Tudo voltou em ordem** ou no estado de
  um tombo, o cursor volta para o campo de leitura: a próxima leitura da pistola entra direto.
- O **termo** lista os tombos com o nº de série; a planilha (aba Empréstimos) ganha a coluna
  **Tombos devolvidos** (no fim, depois de *Registrado por*: as colunas de antes não mudam de lugar);
  "com quem está" (no detalhe do item) e o e-mail de **Cobrar** mostram só os tombos que ainda estão fora.
- **Empréstimos de antes desta versão** continuam valendo: devolvido por inteiro não tem tombo fora;
  devolvido em parte (sem dizer qual tombo voltou) segura os tombos daquela linha até fechar.

### Kits de empréstimo

O que sempre sai junto (notebook + carregador + mouse; adaptador + cabo HDMI para o projetor) vira um
**kit**: no Novo empréstimo, em *O que vai levar*, cada kit é um atalho ("Notebook completo · 3 itens").

- **Um toque** põe todos os itens do kit na lista; tocar de novo **soma** mais um kit. O que não tem
  unidade disponível suficiente entra com o que há ou fica de fora, com o aviso ("Carregador: nenhuma
  unidade disponível — tirado do kit"), sem travar o resto. Depois é só marcar os tombos, como sempre. Digitar o nome do kit no
  campo *Adicionar item* também o encontra.
- **Salvar como kit:** montou uma lista com 2 itens ou mais que ainda não é um kit? O link *Salvar estes N
  itens como kit* pede o nome e guarda os itens com as quantidades da lista.
- **Bipar o kit:** imprima a etiqueta do kit (código de barras `KIT-<nº>` e/ou QR) em Relatórios →
  **Etiquetas** → aba **Kits**, ou pelo botão **Etiqueta** de cada kit. Bipada no campo *Adicionar item*,
  põe o kit inteiro; na busca do Estoque (ou o QR pela câmera do celular), abre o Novo empréstimo já com
  ele; na busca de Empréstimos, abre a devolução do empréstimo em aberto que saiu com aquele kit.
- **Gerenciar:** botão **Kits** no cabeçalho da tela Empréstimos (no celular, menu do usuário → *Kits de
  empréstimo*) ou **Gerenciar** ao lado dos atalhos: criar, editar (nome, descrição, itens e quantidades) e
  excluir (pede confirmação). Técnico e administrador mudam os kits; bolsista e consulta só veem (o bolsista
  usa os kits para emprestar). O nome é único (não diferencia maiúsculas e acentos).
- O empréstimo guarda as **próprias linhas** e o **nome do kit**: o detalhe e o termo mostram "Kit: Notebook
  completo", a planilha (aba Empréstimos) ganha a coluna **Kit**, no fim, e o histórico diz se faltou algo do
  kit ("kit Notebook completo (sem Headset)"). Editar ou excluir o kit depois **não muda** nenhum empréstimo
  já feito, e a etiqueta do kit continua achando o empréstimo (mesmo com o kit renomeado ou com "+" no
  nome). Tocar no mesmo kit de novo soma mais um e avisa ("Kit Apresentação somado de novo: …").

### Quem deve algo: aviso ao emprestar e histórico da pessoa

- **Na busca de pessoas**, quem tem pendência ganha um selo: **1 atrasado** (vermelho), **1 em aberto**
  ou **1 ocorrência** (perda ou defeito nos últimos 12 meses).
- **Ao escolher a pessoa**, logo abaixo do cartão dela aparece o que está pendente: em vermelho o que
  está **atrasado** ("Deve 1 Notebook Lenovo ThinkPad E14 (tombo 5110) — venceu há 3 dias"), em
  neutro o que ela **já está levando** no prazo ("Já está com 1 Mouse USB até 12/12") e em âmbar as
  **perdas e defeitos** do último ano. **Ver** abre aquele empréstimo (dá para registrar a devolução
  ali mesmo e voltar); **Histórico** abre tudo da pessoa.
- **Com atraso**, o botão vira **Emprestar mesmo assim**: quem empresta decide, pode escrever um motivo,
  e isso fica no histórico do novo empréstimo ("Emprestado com atraso pendente"). Perdas e empréstimos
  no prazo só avisam.
- **Regras de empréstimo** (botão **Regras** na tela de Empréstimos ou menu do usuário, só
  administrador): **Avisar** (padrão, como acima) ou **Bloquear** — quem tem atraso só leva outro
  depois de devolver ou com a liberação de um **administrador**, que escreve o motivo. Para os
  demais, o botão fica travado ("Bloqueado: tem atraso") com a explicação.
- **Histórico da pessoa:** toque no cartão dela no detalhe do empréstimo, no avatar na lista (no
  computador, também no nome) ou em **Histórico** na faixa. Mostra quantos empréstimos, em aberto,
  atrasos já tidos e perdas, as pendências, todos os empréstimos (toque para abrir) e, para estudante,
  o(a) professor(a) responsável dos últimos empréstimos. Botões **Novo empréstimo** (já com a pessoa)
  e **Repetir último** (os mesmos itens do último empréstimo, quando ele já voltou e há unidade
  disponível; também aparece no Novo empréstimo ao escolher a pessoa).
- **Sem pessoa duplicada:** quem já está cadastrado é reaproveitado: pelo **login** do AD, pela
  **matrícula** (ignora pontos, traços e zeros à esquerda), pelo **e-mail** ou pelo **nome + tipo +
  turma/setor** (ignora maiúsculas, acentos e espaços). Matrícula e e-mail só valem com o mesmo
  primeiro nome, para um número digitado errado não juntar duas pessoas. Ao cadastrar à mão, o app
  mostra **"Já cadastrado — usar este"** com os parecidos enquanto você digita.
- **Juntar cadastros** (técnico e administrador): cadastros em dobro de antes desta versão aparecem
  no histórico como "Pode ser a mesma pessoa". **Juntar com…** passa todos os empréstimos de um
  cadastro para o outro (o que fica completa o que tiver em branco), registra no histórico de cada
  empréstimo e apaga o cadastro que sobrou. O que foi gravado em cada empréstimo (nome, turma e e-mail
  na data) não muda. Duas contas diferentes do AD não se juntam.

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

**AD fora do ar ou lento:** cada consulta espera no máximo ~4 s. Se o AD não responder, a busca de
pessoas passa 1 minuto sem consultá-lo e mostra na hora as pessoas já cadastradas, com o aviso "AD sem
resposta — tentando de novo em 1 min; dá para cadastrar à mão". **Senha da conta de serviço recusada**
(errada, expirada, conta bloqueada): o app **para de tentar** até a configuração ser salva de novo,
para não bloquear a conta no domínio com tentativas erradas; a tela do Active Directory mostra o motivo
(com a hora da falha e o detalhe técnico, ex.: `connect ECONNREFUSED 10.0.0.5:389`).
**Salvar e testar** sempre tenta, mesmo nesses casos.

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
  barras, o QR ou o nº de série (ou digite). No Estoque acha o item pelos patrimônios; em Empréstimos,
  o empréstimo para devolver (veja [Bipar](#bipar-no-empréstimo-e-na-devolução-leitor-usb-ou-foto)).
  É foto e não câmera ao vivo porque o navegador só libera a câmera ao vivo em HTTPS, e o app roda em
  `http://IP` na rede
- **Etiquetas com QR e/ou código de barras:** em Relatórios (**Etiquetas**), no detalhe do item
  (**Etiqueta**) ou na seleção. Escolha **QR**, **Barras** (Code 128) ou **QR + barras**. O código de
  barras traz `ITEM-<nº>` (itens), `LOCAL-<NOME SEM ACENTO>` (locais) ou `KIT-<nº>` (kits de empréstimo) e é lido por leitor USB tipo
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
- **Relação de bens:** importa a carga do SUAP ou uma planilha e mostra encontrados, não encontrados,
  sobrando, local diferente e emprestados, com planilha da conferência
- **Relatórios:** período 7/30 dias ou tudo, cards de entradas/saídas/em falta/itens,
  saídas por categoria, itens mais movimentados, lista de movimentações. Os números vêm calculados do
  servidor e a lista chega em partes (**Mostrar mais** busca as seguintes), então a tela continua leve
  depois de anos de uso; o detalhe do item traz só o histórico dele (**Ver movimentações mais antigas**)
- **Impressão:** "Solicitação de reposição de estoque" em papel branco com colunas
  Em estoque / Mínimo / Repor (mín.) e coluna "Qtde sugerida" em branco para preencher à mão
- **Equipe:** membros da equipe com perfil de acesso (administrador, técnico, bolsista, só consulta),
  desativar/reativar, troca e redefinição de senha, nome do setor (padrão "SERTI")

## Estrutura

```
server/   API Express + SQLite
          index.js (porta, encerramento limpo), app.js, tz.js (fuso), log.js (log em arquivo),
          paths.js, backup.js, gzip.js, routes.js, auth.js (senhas, sessões, limite de tentativas),
          permissoes.js (perfis de acesso: quem pode o quê),
          db.js (banco e migrações), model.js,
          levantamento.js, emprestimos.js, kits.js (kits de empréstimo), ad.js (Active Directory),
          bens.js (relação de bens do SUAP/planilha e conferência patrimonial),
          export.js (planilha),
          normalize.js, vocab.js (+ vocab.exemplo.json), seed.js
scripts/  windows/ (iniciar-estoque.cmd, config.exemplo.cmd, instalar-/desinstalar-tarefa.ps1)
          linux/estoque.service (systemd)
src/      Front-end React (components/, App.tsx, styles.css)
project/  Protótipo original do Claude Design (referência de design)
chats/    Transcrição da conversa de design (decisões e iterações)
data/     Criada em runtime, fora do git:
            estoque.db                      banco
            estoque-antes-v1-*.db           backup automático antes da migração
            backups/estoque-AAAA-MM-DD.db   backup diário (14 dias + 1 por mês, 12 meses)
            logs/servidor-AAAA-MM.log       registros do servidor (12 meses)
            vocab.json                      (opcional) listas da planilha personalizadas
            levantamentos/*.xlsx            planilhas guardadas no encerramento
            fotos/<id>.jpg, <id>-mini.jpg   fotos dos itens
```

Variáveis de ambiente: `PORT` (padrão 3001), `DATA_DIR` (padrão `./data`), `BACKUP_DIR` (pasta extra
de backup, opcional), `TZ` (padrão `America/Campo_Grande`) e as do Active Directory (`AD_*`).
