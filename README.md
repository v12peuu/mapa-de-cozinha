# Estocaí

SaaS para cozinhas profissionais saberem **onde está cada ingrediente, quanto resta, o que vence primeiro e quem movimentou**. Cada geladeira, freezer, prateleira ou local personalizado aparece num mapa 3D isométrico da cozinha e está ligado a um local real de estoque, com QR Code próprio.

## Rodando localmente

Requisitos: Node 22 ou mais novo.

```bash
npm install
npm run dev
```

- Web: http://localhost:5173 (o Vite faz proxy de `/api` para a API na porta 3001)
- Sem `DATABASE_URL`, a API usa **PGlite** (Postgres embutido) em `./.data/pglite`, cria as tabelas e carrega um restaurante de demonstração.

Contas de demonstração (senha `cozinha123`):

| E-mail | Papel |
| --- | --- |
| `demo@estocai.app` | Administrador (Marina) |
| `gerente@estocai.app` | Gerente (Carla) |
| `equipe@estocai.app` | Funcionário (João) |

Para começar do zero, apague `./.data` ou rode com `SEED_DEMO=0`.

### Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | API (tsx watch) + Vite |
| `npm run build` | Typecheck, build do front (`dist/`) e da API (`dist-server/`) |
| `npm start` | Produção: API servindo o front estático |
| `npm run db:migrate` / `npm run db:seed` | Migrações e dados de demonstração |
| `npm run typecheck` | TypeScript do front e da API |
| `npm test` | Testes de API (PGlite). Com `TEST_DATABASE_URL`, roda também os testes de concorrência em Postgres real |

## Arquitetura

```
shared/      Domínio comum: papéis e permissões, tipos de equipamento, unidades, tipos de movimentação
server/      API Hono + SQL puro
  db/        Cliente (pg ou PGlite), migrações, seed
  routes/    auth, estabelecimentos/equipe, mapa/locais, itens, estoque/movimentações/contagens/alertas/QR
  services/  Motor de movimentações, contagens e consultas de alertas
src/         React 19 + TanStack Router/Query + Tailwind 4
  features/map/        Cena 3D (react-three-fiber), planta 2D, lista e editor
  features/movements/  Fluxo único de entrada, retirada, transferência, perda, abertura e ajuste
  features/qr/         Geração de QR e leitor por câmera
  features/setup/      Blocos de configuração usados no onboarding e em Ajustes
  routes/              Telas
tests/       Testes de fluxo, permissões, isolamento e concorrência
```

### Decisões principais

- **Multiempresa por URL e por banco.** Toda rota de dados é `/api/e/:eid/...` e passa por checagem de vínculo ativo; quem não é membro recebe 404. As tabelas usam chaves estrangeiras compostas `(establishment_id, id)`, então nem um bug na API consegue ligar um lote a um local de outro estabelecimento.
- **Papéis.** Administrador configura a cozinha, itens e acessos. Gerente registra tudo, aplica contagens e faz ajustes. Funcionário registra entrada, retirada, transferência, perda, abertura e envia contagens (divergências ficam pendentes para um gerente).
- **Estoque íntegro.** Quantidades em milésimos inteiros (sem erro de ponto flutuante), saldos travados com `SELECT ... FOR UPDATE`, saída por FEFO (vence primeiro, sai primeiro), `CHECK quantity >= 0` no banco e transferências numa única transação (nunca sai de um lado sem entrar no outro).
- **Auditoria imutável.** A tabela `movements` só aceita inserção (trigger bloqueia UPDATE e DELETE). Perda e ajuste exigem motivo no próprio banco.
- **Clique duplo não duplica.** Cada envio leva um `clientRequestId`; repetir o mesmo pedido devolve a resposta original.
- **QR Codes.** Equipamentos, compartimentos e lotes têm um token aleatório próprio. O QR do equipamento é fixo; o lote tem identidade separada. Abrir `/q/<token>` exige login e vínculo com o estabelecimento: nada é exposto publicamente.
- **Sessões próprias.** Cookie `httpOnly` + `SameSite=Lax`, token guardado só como hash, senha com scrypt, limite de tentativas por IP e por e-mail, proteção CSRF (escritas só em JSON e com Origin do mesmo host) e cabeçalhos de segurança (CSP em produção, anti-iframe, HSTS). Trocar a senha encerra as outras sessões.
- **Validade de verdade.** Retirada nunca usa lote vencido (a escolha automática pula e a manual é bloqueada); o vencido sai como perda com motivo “Vencido”.
- **Mapa 3D com alternativas.** Câmera ortográfica isométrica com rotação e zoom; se não houver WebGL ou a cena falhar, cai para a planta 2D. Há também a visão em lista.

## Publicando no Render

O arquivo `render.yaml` descreve tudo: o app Node e um banco Postgres, já ligados.

1. Crie uma conta em https://render.com (pode entrar com o GitHub).
2. No painel, **New > Blueprint**, autorize o acesso ao repositório e escolha-o.
3. Confira o resumo (app `estocai` + banco `estocai-db`) e clique em **Deploy Blueprint**. Os campos de e-mail (`RESEND_API_KEY`, `MAIL_FROM`) podem ficar em branco.
4. Em alguns minutos o app fica em `https://estocai.onrender.com` (ou parecido). Crie a sua conta pela tela de cadastro.

Cada merge no `main` publica uma nova versão sozinho. Custo previsto: app (US$ 7/mês) + banco (US$ 6/mês) + 1 GB de disco do banco (US$ 0,30/mês).

## Indo para produção

1. **Banco:** Postgres 15+ gerenciado (Neon, Supabase, RDS…) em `DATABASE_URL`. As migrações rodam na inicialização.
2. **E-mail:** `RESEND_API_KEY` e `MAIL_FROM` para recuperação de senha e convites. Sem isso, os links aparecem no log (e, em desenvolvimento, na tela).
3. **HTTPS obrigatório:** o navegador do celular só libera a câmera para o leitor de QR em HTTPS. Defina `APP_URL` com o domínio final.
4. **Hospedagem:** `npm run build && npm start` em qualquer host Node (Render, Fly, Railway). Atrás de proxy, repasse `X-Forwarded-Host` e defina `TRUST_PROXY=1` para o limite de tentativas enxergar o IP real.
5. Ainda faltam para escala: limite de tentativas distribuído (Redis), backups e monitoramento (Sentry/logs), modo offline/PWA para cozinhas com internet instável, impressão de etiquetas em impressora térmica, e planos/pagamentos (fora do escopo desta fase).
