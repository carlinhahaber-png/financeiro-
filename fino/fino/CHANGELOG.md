# Changelog
Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento semântico.

## [0.2.0] - 2026-12-05
### Alterado
- Interface redesenhada a partir das referências: azul-marinho e dourado, Fraunces + Inter, tema claro/escuro, esfera 3D que acompanha a página, faixa de números, brilho e inclinação nos cartões, botões magnéticos, navegação lateral e barra inferior no celular.
- Chat mostra autoria ("regras locais" ou "IA"), fonte do dado e gráfico de apoio.
### Adicionado
- Painel: série de saldo, gastos por semana, comparação com o mesmo período do mês anterior, agentes com avatar, rosca por categoria, exportação CSV, filtros por data.
- Portão de aprovação de compra (migração 002) com desfazer; telas Conexões, Conta, Ajuda, Tarefas e Investimentos (em breve).
- Páginas de Termos e Privacidade; sprite de ícones.

## [0.1.0] - 2026-12-04
### Adicionado
- Cadastro/login com sessão em cookie httpOnly, scrypt e proteção contra enumeração e CSRF.
- Banco SQLite com migrações versionadas (checksum) e criptografia AES-256-GCM por campo, com chave por usuário.
- Contas, cartões, categorias com aprendizado, transações, parcelamentos, assinaturas detectadas, importação CSV.
- Agentes (vigia de duplicidade, alerta diário, resumos semanal/mensal, regras próprias) e avisos.
- Chat com respostas locais; opcional via API da Anthropic (apenas dados agregados).
- Exportação e exclusão de conta (LGPD).
- Landing com Three.js, GSAP e Lenis; dashboard responsivo; tratamento de erros em API e interface.
