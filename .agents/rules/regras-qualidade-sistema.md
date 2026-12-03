---
trigger: always_on
description: Regras de qualidade, prevenção de bugs e checklist obrigatório para o sistema L1MA Motors / Dealflow Hub
---

# Regras de Qualidade e Prevenção de Bugs

## 1. Datas, Competências e Filtros Sempre Dinâmicos
- **Proibido fixar mês/ano em texto** (ex.: `"Novembro"`, `"Outubro"`, `"01 a 30 Nov"`). Todo rótulo de período, competência e semana deve ser calculado dinamicamente com base em `getLocalTodayDateString()` ou no filtro selecionado pelo usuário.
- Ao adicionar um filtro de mês/competência, garantir que **todos** os subcomponentes da tela (cards de resumo, contadores/badges, botões de semana e listagem) respeitem o mesmo filtro.

## 2. Regras de Negócio por Loja, Contrato e Vínculo
- **Separação de marcas/unidades**: manter rigorosamente separados modelos de contrato, logos e regras entre **Multimarcas**, **Elétricas & Autopropelidos** e demais unidades.
- **Folha de Pagamento & Contracheque**:
  - Vendedores **CLT**: `INSS`, `IRRF`, `FGTS` e encargos patronais devem incidir **apenas sobre o salário fixo (`salarioBase`)**, nunca sobre comissões/premiações variáveis.
  - Cargo/vínculo **Terceirizado**: sem descontos de INSS/IRRF/FGTS CLT.
  - Toda edição na aba `Configuração` deve refletir imediatamente em `Fechar Folha`, `Folha Mensal` e no PDF do contracheque.

## 3. PDFs, Contratos e Impressão
- Sempre validar visualmente o PDF gerado após alterações de texto, fonte ou logo (nunca confiar só no código):
  - Conferir alinhamento de trechos em **negrito** e texto normal;
  - Garantir que contratos de 1 página caibam integralmente em **1 única página A4** sem cortar o bloco de assinaturas;
  - Usar logos PNG com fundo transparente e proporção preservada.

## 4. Interface, Modais e Rolagem
- Modais e previews dentro de layouts com `overflow`/`transform` devem ser renderizados via `createPortal(..., document.body)`.
- Menus laterais (`Sidebar`) e áreas roláveis independentes devem isolar o scroll (`overscroll-behavior: contain`) para não travar nem rolar a página errada.
- Inputs `type="number"` não devem alterar valor ao usar o scroll do mouse.

## 5. Banco de Dados (Supabase), Sessão e Sincronização
- Dados operacionais críticos (configurações de folha, comprovantes, NFs, contratos) devem sincronizar com o Supabase, tratando falhas de sessão expirada (`401`/`403`) com aviso claro ao usuário.
- Nunca rodar alterações destrutivas no banco sem backup prévio e validação em consultas de leitura primeiro.

## 6. Checklist Obrigatório Antes de Concluir ou Subir para a Web
1. Rodar `npx tsc --noEmit` e garantir **0 erros** de TypeScript.
2. Testar a tela alterada diretamente no navegador (`http://localhost:1234`) verificando console, requisições de rede e fluxo completo.
3. Antes de subir alterações para produção (`git push origin main`), rodar `npm run build` com sucesso e confirmar `git status -sb` limpo após o push.
