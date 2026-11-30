# Mimo Shake — frontend

PDV + gestão (ERP) da sorveteria Mimo Shake: sorvete por kg e milkshakes. É um **PWA offline-first**:
o caixa continua vendendo sem internet e tudo é enviado ao servidor quando a conexão volta.

Telas: PDV (tela cheia), Caixa, Produtos, Estoque, Contas a pagar, Dashboard, Relatório do dia,
Sincronização, Usuários e Configurações. O contrato com o backend está em [`docs/API.md`](docs/API.md)
e os protótipos aprovados em `docs/prototipos/`.

Stack: Vite + React 18 + TypeScript, Tailwind CSS 3, React Router 6, TanStack Query 5, Dexie 4 (IndexedDB),
Zustand, vite-plugin-pwa (Workbox). Fontes Bricolage Grotesque e Inter embutidas (funcionam offline).

## Rodar localmente

Requisitos: Node 20+ e npm.

```bash
npm ci
cp .env.example .env      # ajuste VITE_API_URL se a API não estiver em localhost:3000
npm run dev               # http://localhost:5173
```

Outros comandos:

| Comando | O que faz |
|---|---|
| `npm run build` | checa tipos (tsc) e gera `dist/` com o service worker |
| `npm run preview` | serve o build (teste do PWA/offline) |
| `npm test` | testes (Vitest) |
| `npm run test:e2e` | integração ao vivo com a API: sobe PostgreSQL temporário + backend compilado (`../mimo-shake-backend` ou `BACKEND_DIR`) e roda `src/test/live.e2e.test.tsx`; `-- --no-build` reaproveita o `dist/` do backend, `-- --serve` só sobe banco + API |
| `npm run lint` | ESLint |
| `npm run icons` | regera os ícones PNG em `public/icons` (só se mudar o desenho) |

## Variáveis de ambiente

| Variável | Exemplo | Uso |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3000` | endereço da API (sem `/api` no fim). É embutida no build. |

A API precisa liberar CORS com `credentials` para o domínio do frontend (o refresh token vai em cookie httpOnly).

## Deploy no Render (Static Site)

O arquivo `render.yaml` já descreve o site estático:

1. No Render: **New → Blueprint** e escolha este repositório (ou **New → Static Site** com
   build `npm ci && npm run build` e publish `dist`).
2. Defina `API_URL` (ou `VITE_API_URL`) com a URL pública da API, sem `/` no fim (ela não fica no repositório).
3. A regra de rewrite `/* → /index.html` já está no `render.yaml` (rotas do React Router).
4. No backend, inclua o domínio do Render na lista de origens do CORS.

`sw.js` e `index.html` são servidos sem cache para que a atualização do app chegue logo.
A nova versão **nunca recarrega sozinha**: aparece um aviso “Atualizar agora” só quando não há venda em andamento.

## Como funciona o offline

- **Dados locais (IndexedDB/Dexie):** catálogo, configurações, aprovadores (PIN), sessão de caixa aberta,
  vendas do aparelho e a **outbox** (fila de operações).
- **Uma camada de comandos** (`src/lib/commands`): venda, cancelamento, abertura/sangria/suprimento/fechamento de caixa
  e movimentos de estoque gravam o estado local **e** a operação na outbox na mesma transação. O caminho é o mesmo
  online e offline.
- **Motor de sincronização** (`src/lib/sync`): conectividade real por `GET /health` (3 s), envio FIFO em lotes de 50
  para `/sync/push`, backoff exponencial com jitter (2 s → 5 min), só uma aba sincroniza (Web Locks). Resultado por
  operação: aceita → enviada; conflito → enviada e sinalizada; recusada → fica visível em Sincronização para
  reenvio manual. O catálogo é atualizado por `/sync/pull` após login, após cada envio e a cada 5 min.
- **Indicador** no topo com 6 estados: tudo enviado, pendências, sincronizando, sem internet, falha, conflito.
- **Login offline:** depois de um login online, o aparelho guarda só um verificador PBKDF2-SHA256 da senha
  (310 mil iterações) e permite entrar sem internet pelo prazo `offlineSessionHours` das configurações.
- **PIN de gerente** (desconto acima do limite, sangria, diferença no fechamento, cancelamento) é conferido no
  aparelho com os verificadores enviados pelo servidor; a operação leva o `approverId`.
- O token de acesso fica só em memória; o refresh é por cookie httpOnly.
- Venda numerada localmente como `T02-000184`; o servidor devolve o número global.

Telas administrativas (produtos, contas, relatórios, usuários) leem direto da API e mostram um aviso claro quando
estão sem conexão.
