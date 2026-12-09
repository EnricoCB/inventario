// Fuso da aplicação: prazos dos empréstimos ("vence hoje", atraso) e datas da planilha usam a hora
// local do processo. Fixado aqui para não depender do fuso da máquina (uma VM costuma vir em UTC).
// Padrão: Mato Grosso do Sul (UTC-4, sem horário de verão). Outro campus: defina a variável TZ antes
// de iniciar (ex.: TZ=America/Sao_Paulo). Importe este arquivo ANTES de qualquer outro módulo.
process.env.TZ ||= 'America/Campo_Grande';
