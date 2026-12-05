# Fino

Assistente financeiro com IA: organiza gastos, acompanha parcelas e assinaturas, avisa por agentes e responde perguntas no chat. Dados sensíveis são criptografados no banco.

## Rodando no seu computador
Requisitos: Node.js 24 (testado no 24).
```bash
npm install
cp .env.example .env        # no Windows: copy .env.example .env
npm run keygen              # cole a linha APP_MASTER_KEY=... dentro do .env
npm start                   # http://localhost:3000
npm test                    # 16 testes (criptografia e API)
```
Crie uma conta e clique em **Carregar dados de exemplo** para explorar tudo.

## Estrutura
```
src/config.js            variáveis de ambiente (falha cedo se faltar a chave)
src/crypto/vault.js      AES-256-GCM, chave por usuário, índice cego, scrypt
src/db/migrations/       SQL versionado (nunca edite uma migração já aplicada)
src/services/            categorização, insights, agentes, chat, dados de exemplo
src/routes/              /api/auth e /api/*
src/middleware/          autenticação, CSRF, validação (zod), erros
public/                  landing (esfera Three.js + GSAP + Lenis), painel e páginas legais
public/icons.svg         sprite de ícones (uso: <use href="/icons.svg#i-nome">)
tests/                   node:test
```

## Interface
Identidade azul-marinho e dourado (`#0f1e3f`, `#213a56`, `#cdaa80`, `#997953`), Fraunces nos títulos e Inter nos dados (números tabulares). Texto sobre dourado é sempre azul-marinho. Tema claro/escuro (o botão salva a escolha), "Ocultar saldos", barra lateral no desktop e barra inferior de 5 itens no celular. Respeita "reduzir movimento". Os tokens estão no topo de `public/css/styles.css`.

Telas: Início, Chat, Transações, Parcelas e assinaturas, Categorias, Agentes, Cartões, Conexões, Conta e Ajuda. **Tarefas** e **Investimentos** aparecem como "em breve". O cartão de **aprovação de compra** é um portão de demonstração: registra aprovar/recusar/desfazer, mas o Fino não executa compras.

## Segurança (como funciona)
- **Campos cifrados** (AES-256-GCM, IV aleatório): valores, descrições, estabelecimentos, notas, saldos, nomes de contas, e-mail, avisos e chat. O contexto `tabela.coluna:id` entra como dado autenticado, então um valor copiado para outra linha não decifra.
- **Chaves**: `APP_MASTER_KEY` (fora do banco) deriva a chave de embrulho via HKDF; cada usuário tem uma chave de dados própria, guardada embrulhada.
- **Índices cegos** (HMAC-SHA256) para buscar e-mail e agrupar estabelecimentos sem guardar o texto.
- **Senhas**: scrypt (N=32768) com salt único. **Sessões**: token aleatório, só o hash SHA-256 vai ao banco; cookie `httpOnly`, `SameSite=Strict`, `Secure` em produção.
- Cabeçalhos via Helmet com CSP restrita (sem scripts de terceiros: Three, GSAP, Lenis e fontes são servidos por você), limite de tentativas no login e cabeçalho anti-CSRF.
- **LGPD**: exportar (`GET /api/me/export`) e apagar tudo (`DELETE /api/me`).

### Limites que você precisa conhecer
- O servidor precisa da chave para ler os dados (os agentes rodam sem você estar logada), então quem controla o servidor **e** a `APP_MASTER_KEY` lê tudo. O ganho é contra vazamento do arquivo `.db`, backups e acesso só ao banco.
- **Perdeu a `APP_MASTER_KEY`, perdeu os dados.** Guarde um backup em gerenciador de senhas. Trocar a chave exige recifrar (não implementado).
- Para cifrar também o arquivo inteiro (metadados como datas e categorias ficam em claro), use disco criptografado (BitLocker/FileVault) ou SQLCipher.
- Em produção use HTTPS (`NODE_ENV=production` ativa cookie `Secure`).

## O que ainda não existe
- **Open Finance real**: exige um agregador autorizado (ex.: Pluggy, Belvo) e credenciais. Hoje: contas manuais, importação CSV (`data;descrição;valor`, gasto negativo) e dados de exemplo. O ponto de entrada seria uma rota que chame o agregador e use `insertTransaction`.
- WhatsApp, e-mail e push dos agentes (hoje os avisos ficam no sino), investimentos/CDB, Tarefas (agente que executa) e compras reais.
- Planos e preços: projeto pessoal, não há assinatura.
- **Chat com IA**: sem chave, responde por regras locais. Com `ANTHROPIC_API_KEY`, envia à API apenas totais agregados, nunca descrições ou valores de transações.

## Versionamento e GitHub
```bash
git init -b main && git add . && git commit -m "feat: versão inicial"
git remote add origin https://github.com/SEU-USUARIO/fino.git
git push -u origin main
```
`.env` e `data/*.db` já estão no `.gitignore`. Antes de subir, rode `git status` e confirme que não aparecem. Se uma chave vazar, gere outra e recifre os dados. Use branches `feat/...` e Conventional Commits; o CI roda os testes em Node 24.
