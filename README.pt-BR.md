# Savage Worlds Compatibility Package for Gravewright

![Savage Worlds Fan Product](assets/branding/savage-worlds-logo.png)

Sistema gratuito de SWADE para o Gravewright VTT: fichas de Carta Selvagem e de Extra, modelos de item em branco, Cartas de Ação e automação de rolagens. **0.2.1**.

[English](README.md) · [Baixar ZIP](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/releases/tag/v0.2.1) · [Notas de versão](RELEASE-0.2.1.md) · [Relatar problema](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/issues)

Para jogar, você precisa das regras de Savage Worlds. O pacote não traz textos de livro, cenários, personagens nem catálogos: coleções e descrições começam vazias, e a mesa escreve as suas.

This game references the Savage Worlds game system, available from Pinnacle Entertainment Group at www.peginc.com. Savage Worlds and all associated logos and trademarks are copyrights of Pinnacle Entertainment Group. Used with permission. Pinnacle makes no representation or warranty as to the quality, viability, or suitability for purpose of this product.

## Requisitos

| Componente | Versão |
| --- | --- |
| [Gravewright VTT](https://github.com/Gravewright/gravewright/releases) | **0.5.0 ou mais recente** |
| [Translator](https://github.com/Gravewright/translator), para português ou espanhol | **0.1.8 ou mais recente** |

## Instalar

1. O dono do servidor abre **Sistemas → Instalar sistema** e instala o **Savage Worlds Compatibility Package for Gravewright** pelo Marketplace.
2. Crie uma mesa com o sistema. Em uma mesa existente, selecione a versão em **Configurações → Extensões** e recarregue as páginas abertas.
3. Na primeira vez que o mestre abre a mesa, **Configurar a mesa** pede o baralho de ação e as regras da mesa. **Concluir** salva os dois.
4. Para português ou espanhol, ligue o Translator na mesa. Cada pessoa escolhe o idioma em **Configurações → Preferências**.

Para instalar por arquivo, baixe o ZIP da [versão](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/releases/tag/v0.2.1), confira o SHA-256 e use **Sistemas → Instalar sistema → Instalar de ZIP**.

## Configuração da mesa

A mesma janela fica sempre à disposição do mestre em **Configurações → Sistema → Personalizar**.

- **Baralho de ação:** Clássico Marfim, Gravewright Escuro ou Gravura Aventura, cada um com 52 cartas, dois Curingas e verso. Outro baralho da mesa também pode ser usado.
- **Regras da mesa:** Pontos de Poder, limite de ferimentos por golpe, Benes por Curinga, ferimentos que reduzem a Movimentação, penalidades de carga, e o nome e a exibição da moeda.
- **Sobre:** o logotipo e o aviso de permissão.

Os jogadores veem as opções e as cartas. Um personagem pode ter exceções próprias às regras da mesa.

Um baralho criado em **Sua mão → Baralhos** precisa de 52 cartas e dois Curingas, com imagem e com nomes como `A ♠`, `K ♥`, `★ 1` e `★ 2`.

## Fichas

- **Carta Selvagem:** abas Principal, Equipamento, Características, Poderes e Anotações. A faixa do topo mostra o retrato. Os atributos ficam em uma linha, as perícias na aba principal e os favoritos em primeiro.
- **Extra:** tudo em uma página só.
- **Itens:** treze tipos, cada um com a sua ficha: arma, armadura, equipamento, consumível, veículo, dispositivo arcano, perícia, Vantagem, Complicação, ancestralidade, característica racial, poder e efeito.
- **Jogo e edição:** a ficha abre pronta para jogar. O **Modo de edição** mostra os campos e as configurações. **Ler**, no menu **⋮** de uma linha, mostra o texto completo.
- **Origem de um valor:** passe o mouse em Aparar, Resistência, Movimentação, um atributo ou uma perícia para ver de onde vem o número.
- **Configurar personagem:** Dado Selvagem, Tamanho, ferimentos, Movimentação, carga, iniciativa, exceções e progressos.

Aparar, Resistência, armadura, Movimentação, carga e Estágio são calculados. Um valor definido à mão sempre prevalece. Fichas antigas com totais digitados ficam com eles até **Calcular valores derivados** ser ligado.

## Mercadores e tesouro

Comprar, vender, pegar o saque e dividir dinheiro na mesa mudam a ficha de Carta Selvagem ou de Extra: o dinheiro e a aba **Equipamento**. O preço é o **Custo** do item, na moeda da mesa. O dinheiro precisa ser um número.

## Rolagens

- Ases, Dado Selvagem, rolagens sem perícia e resistidas, sucessos, ampliações, Falhas Críticas e novas rolagens com Bene.
- Ferimentos, Fadiga, condições, carga e ações múltiplas somam as suas penalidades.
- Armas corpo a corpo usam Lutar, armas de arremesso usam Atletismo e as outras à distância usam Atirar.
- O dano compara Resistência e armadura, e oferece a Absorção antes de aplicar os ferimentos.
- Os poderes têm uma reserva para cada Antecedente Arcano, com ativação, pontos reduzidos, manutenção, duração e descanso.

## Combate

- **Cartas de Ação:** cada combatente mostra a carta inteira, com o valor ao lado. Clicar ou tocar amplia.
- **Ordem de turnos:** naipes, grupos, Aguardar, carta extra por Bene e o bônus do Curinga.
- **Rodadas:** o mestre distribui as cartas e confirma **Começar rodada** depois das compras extras. **Pausar** guarda as cartas, a rodada e o turno.
- **Benes:** uma reserva do mestre, que pode dar um a um NPC ou Extra sem nenhum.
- **Durações:** os efeitos configurados contam conforme os turnos passam. Voltar um turno não desfaz o que já foi resolvido.
- **O que os jogadores veem:** combatentes ocultos ficam só com o mestre. Só o mestre muda o combate.

Trocar o baralho de um combate exige encerrá-lo. Nada roda depois que todos fecham a mesa.

## Problemas

| Sintoma | Confira |
| --- | --- |
| O combate não começa | Um combatente na cena e um baralho escolhido em **Personalizar** |
| O baralho parou no meio | **Concluir** de novo: continua da última carta |
| A interface continua em inglês | Translator ligado na mesa e o idioma em **Preferências** |
| Um turno parou no meio | **Concluir**, na ordem de turnos |
| Uma mesa antiga tem o módulo Server Rules | **Personalizar → Sobre → Instalação anterior** |

Ao [relatar um problema](https://github.com/Gravewright/Savage-Worlds-Compatibility-Package-for-Gravewright/issues), informe as versões do VTT, do sistema e do Translator, e os passos. Tire dados pessoais dos registros.

## Desenvolver

Exige **Node.js 24**, **Python 3.14+**, [uv](https://docs.astral.sh/uv/) e uma cópia separada e sem alterações do **VTT 0.5.0**. Não há dependências npm.

```sh
git clone --branch v0.5.0 --depth 1 https://github.com/Gravewright/gravewright.git ../gravewright
export GRAVEWRIGHT_TEST_HOST_ROOT="$(realpath ../gravewright)"
uv sync --project "$GRAVEWRIGHT_TEST_HOST_ROOT" --locked
npm test
node --test scripts/cards/test_decks.mjs
python scripts/build.py
python scripts/validate_package.py
python -m unittest discover -s tests -p test_package.py
"$GRAVEWRIGHT_TEST_HOST_ROOT/.venv/bin/python" tests/run_host_tests.py
```

- `scripts/build.py` gera um ZIP com o SHA-256 em `dist/`. Código Python, ferramentas e testes ficam fora dele.
- Os textos da interface ficam em `locales/`. Os três catálogos precisam das mesmas chaves e dos mesmos marcadores, como `{count}`.
- Os testes de navegador em `tests/` e `tests/e2e/` criam mesas descartáveis. Nunca aponte para uma mesa real. `tests/e2e/layout.py` abre cada ficha, item e janela em três idiomas, no computador e no celular.
- `server/` é uma referência arquivada e não faz parte do sistema.

## Licenças

O código e a arte original são [MIT](LICENSE.md). Essa licença não cobre o nome Savage Worlds, as suas marcas nem o logotipo, que é o arquivo fornecido para uso com permissão, sem alterações. As fontes usam a SIL Open Font License. Veja o [NOTICE.md](NOTICE.md).
