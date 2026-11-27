# claude-animation-engine

Motor de animação procedural para vídeos narrados (1920×1080, 30 fps): personagens 2D desenhados sobre um esqueleto 3D, mundo 3D construído em código e render determinístico quadro a quadro.

**Stack:** Three.js no Chrome sem janela (Playwright) → JPEG por quadro → ffmpeg.
**Princípio:** tudo é função pura de `(cena.json, t)`. Sem `Math.random`, sem relógio. Qualquer quadro pode ser refeito isoladamente.

## Estado das fases

| Fase | Conteúdo | Estado |
|---|---|---|
| 1 | Esqueleto 3D, IK de dois ossos, caminhada com pé travado, giro, sentar, agachar, ajoelhar, alcançar, olhar | ✅ |
| 2 | Desenho 2D por quadro sobre o esqueleto, roupas em volume, cabelo e chapéus, integração na cena 3D com sombras, pulo e queda | ✅ |
| 3 | Rosto: cel shading pela luz, expressões mistas, transições escalonadas, piscadas | ⏳ |
| 4 | Mundo procedural: kit de objetos com partes móveis, texturas procedurais, reatividade a eventos | ⏳ |
| 5 | Luz e tempo: sol, céu, dia → pôr do sol → noite, faróis | ⏳ |
| 6 | Câmera narrativa: planos, zoom por palavra-gatilho, tremida | ⏳ |
| 7 | Pipeline final, verificação e marcações para sonoplastia | ⏳ |

## Uso

```bash
npm install
npm test                                                     # física do esqueleto em todas as cenas
node render/render.mjs scenes/fase1-teste/scene.json --stills 2,7.4,14   # quadros + folha de contato em out/
node render/render.mjs scenes/fase1-teste/scene.json --video             # vídeo inteiro
node render/render.mjs scenes/x/scene.json --video --from 0 --to 8 --out out/x/cena1.mp4   # um trecho
```

Render sem GPU (CPU/llvmpipe), 1080p: ~0,3 s por quadro só com esqueleto (Fase 1) e ~0,65 s por quadro com dois personagens desenhados (Fase 2), ou seja, ~20 s de render por segundo de vídeo. Renderize por cena/trecho e junte com `ffmpeg -f concat -c copy`.

## Formato da cena (`scene.json`)

```jsonc
{
  "fps": 30, "width": 1920, "height": 1080,
  "duration": 19,                         // opcional (padrão: fim da última ação + 1 s)
  "sun": { "azDeg": 320, "elevDeg": 40 },   // direção do sol (az 0 = vindo de +Z); move sombras e cel shading
  "debug": { "skeleton": true },          // opcional: mostra o esqueleto e as marcas dos pés em vez do desenho
  "props": [                              // Fase 1: objetos simples; Fase 4 traz o kit procedural
    { "type": "table", "pos": [x, z], "yawDeg": 90, "size": [largura, altura, profundidade] },
    { "type": "chair", "pos": [x, z], "yawDeg": 90, "seatHeight": 0.45 },
    { "type": "box",   "pos": [x, z], "base": 0.74, "size": [0.18, 0.18, 0.18], "color": "#d9534f" }
  ],
  "characters": [{
    "id": "ana",
    "start": { "pos": [x, z], "yawDeg": 0 },     // yaw 0 = olhando para +Z; 90 = para +X
    "props": { "standPelvisY": 0.93 },           // opcional: proporções (ver DEFAULT_PROPS em engine/rig.js)
    "look": { ... },                             // aparência (ver abaixo)
    "actions": [ ... ]
  }],
  "camera": { "follow": "ana", "smooth": 0.7, "keys": [{ "t": 0, "az": 20, "dist": 5.6, "height": 0.9, "fov": 38, "lookY": 0.2 }] }
}
```

### Tempo das ações (`t`)

- `2.5`: absoluto, em segundos
- `"+0.3"`: 0,3 s depois do **fim** da ação anterior da lista (`"+-0.7"` = 0,7 s antes do fim)
- `"&0.5"`: 0,5 s depois do **início** da ação anterior

`npm test` imprime a linha do tempo resolvida (início/fim reais de cada ação). Use isso para alinhar com a narração.

### Ações

Locomoção é sequencial: uma termina antes da próxima começar.

| tipo | parâmetros | observações |
|---|---|---|
| `walk` | `path: [[x,z],...]`, `speed` (m/s, padrão 1.25), `stride` (0.7), `startSide` | O caminho parte da posição atual e é suavizado (Catmull-Rom). Os passos são planejados para que o pé fique travado no chão durante o apoio. Termina com os pés juntos. |
| `turn` | `yawDeg` ou `faceTo: [x,z]`, `dur` | Giro no lugar com passinhos alternados. A cabeça lidera o giro. |
| `sit` | `seatHeight` (0.45), `back` (0.38), `dur` | Senta para trás. Ponha a cadeira com o assento em `posição_atual − frente·0.38`, olhando na mesma direção do personagem. |
| `stand` | `dur` | Levanta de sit/crouch/kneel. Ao sair do kneel, traz o pé de trás para junto. |
| `crouch` | `dur` | Agacha com os pés plantados. |
| `kneel` | `knee: "R" \| "L"`, `dur` | Ajoelha: um passo à frente, joelho no chão, dedos dobrados. |
| `wait` | `dur` | Só ocupa tempo na trilha de locomoção. |
| `jump` | `height` (0.35 m), `dist` (0 = no lugar) | Antecipação, impulso com braços, voo balístico, aterrissagem com absorção. |
| `fall` | `dir: "back" \| "forward"` | `back`: escorrega e cai sentado com as mãos atrás. `forward`: tropeça e cai de joelhos e mãos. Depois use `stand`, que escolhe o jeito certo de levantar do chão. |

Camadas paralelas, que valem em qualquer pose:

| tipo | parâmetros | observações |
|---|---|---|
| `reach` | `hand`, `target: [x,y,z]`, `in`, `hold`, `out` | A mão vai ao ponto do mundo e o tronco inclina automaticamente o necessário. |
| `look` | `target: [x,y,z] \| "camera"`, `in`, `hold`, `out` | A cabeça (e um pouco o peito) orienta para o alvo. |

Automático: respiração, troca de peso, micro-movimento de cabeça, cabeça atrasada ~0,12 s em relação ao corpo, balanço de braços oposto às pernas, quique e balanço lateral da pelve.

### Aparência (`look`)

```jsonc
{
  "skin": "#ffffff",            // rosto e mãos (branco limpo por padrão)
  "shirt": "#e8a33d", "pants": "#36475e", "shoes": "#2b2622",
  "sleeves": "short",           // "long" | "short"
  "stripes": { "color": "#f6d48f", "count": 4, "width": 0.045 },
  "buttons": true,              // carcela + botões no centro do peito
  "tie": "#b23a3a",
  "hair": { "color": "#3a2a20", "style": "bob" },     // "short" | "bob"
  "hat": { "type": "fedora", "color": "#4a4038" },    // "fedora" | "cap"
  "outline": "#1f1f27", "lineWidth": 0.011,           // contorno (em metros, vira px pela distância)
  "shadeTint": "#a9b2cc", "skinShade": "#c3cbe0",     // multiplicadores da sombra
  "build": { "shoulders": 1, "belly": 1, "hips": 1, "limbs": 1 }
}
```

### Como o desenho 2D funciona

- A cada quadro, o esqueleto 3D é projetado com a câmera da cena e o personagem é **redesenhado do zero** num Canvas 2D.
- **Membros:** dois círculos unidos por tangentes, afinando do quadril ao tornozelo e do ombro ao punho.
- **Tronco:** silhueta = envoltória das seções elípticas 3D (quadril, cintura, peito, ombros), seguindo a inclinação e a torção.
- **Roupas:** listras, cós, carcela, botões e gravata ficam em coordenadas (v, θ) da superfície 3D do tronco. Projetadas, elas **comprimem nas bordas** quando o personagem gira, e os botões viram elipses de lado.
- **Cabelo e chapéu:** malhas de quadriláteros presas à cabeça, sombreadas em 2 tons pela luz real. A parte de trás do cabelo é desenhada antes do rosto e a da frente depois.
- **Ordem entre partes:** pintor por profundidade (perna de trás → tronco → braço da frente...). Contorno só na silhueta de cada parte.
- **Cel shading pelo sol:** a sombra é a região da forma que não é coberta por ela mesma deslocada na direção da luz (na tela). O tamanho do deslocamento depende de a luz vir de frente, de lado ou de trás. Com luz lateral ou traseira aparece o brilho de borda.
- **Integração 3D:** o canvas vira textura de um plano paralelo à câmera, posicionado na profundidade do ponto mais próximo do personagem. Assim objetos 3D à frente o ocultam (ex.: a mesa na frente das pernas). A sombra no chão vem de cápsulas 3D invisíveis presas ao esqueleto.

Limitações conhecidas (tratadas nas próximas fases):
- O plano tem uma única profundidade, então um objeto *entre* partes do corpo (ex.: encosto da cadeira visto por trás) ainda não oculta só parte do personagem.
- As sombras do mundo ainda não caem *sobre* o personagem (Fase 5).

## Arquitetura

```
engine/
  math.js         easing, ângulos, PRNG e ruído com semente
  path.js         caminho suavizado com parametrização por comprimento
  ik.js           IK analítico de dois ossos com polo
  rig.js          proporções, solver do esqueleto, limite suave de extensão da perna
  locomotion.js   FootTrack (pé travado), caminhada, giro, poses
  moves.js        movimentos por chaves no referencial do corpo: pulo, quedas, levantar do chão
  character.js    linha do tempo de ações + camadas (alcançar, olhar, respiração)
  camera.js       câmera que segue (provisória, até a Fase 6)
  scene.js        cena = dados → avaliação em qualquer t (roda no node e no navegador)
  draw/shapes.js       projeção, membros afinados, envoltória, cores, cel shading por deslocamento
  draw/character2d.js  personagem 2D: pernas, tronco + roupas, braços, cabeça, cabelo, chapéus
  view/view.js    cena Three.js: chão, sol, objetos, plano do desenho 2D, cápsulas de sombra
render/
  player.html     página que expõe window.renderAt(t)
  render.mjs      stills + folha de contato, ou vídeo por trecho
tests/run.mjs     deslize do pé, erro do IK, direção do joelho, pé no chão
scenes/<nome>/scene.json
```

## Garantias testadas (`npm test`)

- Pé apoiado: deslize **0,000 mm/quadro**. Fora de um passo, o pé fica exatamente na última posição plantada.
- IK da perna sempre alcança o alvo: a pelve abaixa suavemente para a perna não passar de 96% de extensão (`maxLegExtension`), o que também evita o "estalo" do joelho.
- Joelho sempre dobra para a frente e nenhum pé atravessa o chão.

## Regras de render

1. Antes de qualquer render completo, renderize os quadros mais carregados (`--stills`) em tamanho real, olhe e corrija.
2. Um .mp4 por cena, escrito como `.tmp.mp4` e renomeado só quando o ffmpeg sai com 0.
3. Junte as cenas com o concat demuxer (`-c copy`) e adicione o áudio depois com `-c:v copy`.
