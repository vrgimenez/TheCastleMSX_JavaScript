# CASTLE FORGE

Motor + editor moderno para **The Castle** (ASCII, 1986, MSX1), reconstruido a
partir de los datos reales de la ROM y dumps de VRAM de openMSX.

No es un port del binario original: es una aplicación nueva (web, Canvas + JS)
que **replica la funcionalidad** y se alimenta de los assets extraídos, con un
editor integrado para modificar tiles, mapas y entidades.

## Estructura

```
castle/
├── extractor/extract.py   # ROM + dumps VRAM -> data/assets.json
├── data/assets.json       # assets canónicos (paleta, tiles, salas, player, sprites)
├── src/
│   ├── core.js            # VDP renderer (TMS9918A Screen 2), carga de assets
│   ├── engine.js          # motor de juego: física, enemigos, llaves, puertas
│   └── editors.js         # editores de tiles/mapas/entidades + UI
└── (build) castle_forge.html  # app autocontenida (todo embebido, abre sin servidor)
```

## La app (castle_forge.html)

Abrir con doble click. Cuatro modos:

- **▶ MOTOR** — jugá. Flechas/WASD para mover, ↑/W/Espacio para saltar.
  Sliders para ajustar velocidad/salto/gravedad en vivo. Muerte por enemigos,
  llaves que suman score, puertas que requieren llave, vidas.
- **▦ TILES** — editor pixel-a-pixel con paleta TMS9918A (16 colores),
  3 bancos/tercios, tileset de 256. Click izq pinta, der borra.
- **▣ MAPAS** — pintá el layout de cada sala celda por celda.
- **✦ ENTIDADES** — colocá enemigos/llaves/puertas, asignales sprites del banco
  extraído de la ROM, configurá velocidad/dirección/vuelo de enemigos.

**⤓ exportar / ⤒ importar** en el footer: guardás tus cambios a `assets.json`
y los recargás.

## ¿De dónde salen los datos?

- **Tiles, paleta, salas:** dumps de Physical VRAM de openMSX (`vram/*.bin`).
- **Jugador:** extraído de la ROM en `0x5DD6` (4 frames × 3 capas de color).
- **Banco de sprites:** 48 sprites 16×16 desde la ROM, para asignar a entidades.

## Dónde se modifica el comportamiento del personaje

En `src/engine.js`, bloque `BEHAVIOR` (al principio del módulo Engine):
velocidad, salto, gravedad, caída máxima, animación, caja de colisión, spawn,
tiles atravesables. También ajustable en vivo desde el panel del MOTOR.

## Regenerar assets

```
cd extractor && python3 extract.py   # regenera ../data/assets.json
```
Para sumar salas: volcá más Physical VRAM dumps desde openMSX a `vram/` y
agregalos a la lista `dumps` en `extract.py`.

## Ingeniería inversa

Ver `REVERSE_ENGINEERING.md` para los hallazgos extraídos del disasm:
direcciones de RAM del jugador, lógica de movimiento (sub_40BB), regla de
colisión real (`tile & 0x0A`), sistema de scripts de sala, sprites del jugador,
y el estado de la RE de enemigos/llaves/puertas.

Herramienta de análisis: `extractor/analyze.py`
```
python3 analyze.py sub_40BB        # detalle de una subrutina
python3 analyze.py --ram 0xEAD6    # quién toca esa dirección de RAM
python3 analyze.py --calls sub_40BB  # árbol de llamadas
```

## Emulador fiel (MSX1) — emu/

La pestaña **◉ EMULADOR** ejecuta la ROM original en un emulador propio.
Es la opción de máxima fidelidad: el Z80 corre el código real, así que el
movimiento del personaje, los enemigos, las puertas y todo el comportamiento
son exactamente los del juego de 1986.

```
emu/
├── z80_core.js   # CPU Z80 (Molly Howell, MIT) — completa y testeada
├── vdp.js        # VDP TMS9918A propio (VRAM, registros, render Screen 2 + sprites)
├── psg.js        # PSG AY-3-8910 (stub; audio pendiente)
├── msx.js        # máquina MSX: memoria, puertos, BIOS stub (rutinas que el juego usa)
└── emulator.js   # interfaz navegador: input de teclado, render loop 60fps
```

**Por qué un BIOS stub propio:** la BIOS del MSX es propietaria. El juego usa
~20 rutinas estándar (WRTVRM, RDVRM, LDIRVM, CHGMOD, GTSTCK, GTTRIG, CLRSPR…)
que implementamos nosotros en `msx.js::_execBios()`. Sin dependencias de ROMs
externas.

**Hallazgos de RE que hicieron arrancar el juego** (ver REVERSE_ENGINEERING.md):
el disassembler etiquetó mal rutinas BIOS — `0x004D` es WRTVRM (no CHGMOD), el
display se mantiene encendido vía el handler de interrupt (KEYINT) que restaura
los registros del VDP cada VBlank.

**Modo "gráficos mejorados":** como el VDP/VRAM son nuestros, el editor de tiles
puede inyectar gráficos modificados a la VRAM emulada en runtime — la base para
tener el original fiel y una versión con arte nuevo sobre el mismo motor.

## El puente emulador → editor

La filosofía del proyecto: **no emular por emular, sino usar el emulador como
fuente de verdad para alimentar nuestro motor con data real, y después editarla.**

Flujo:
1. La pestaña EMULADOR ejecuta la ROM real (data 100% fiel).
2. Botón **⤓ Capturar pantalla a assets**: toma la VRAM viva (name table, tiles,
   sprites) y la vuelca como una sala nueva en `ASSETS.rooms`, en el mismo
   formato que el resto.
3. Esa sala capturada se abre en MAPAS / TILES / ENTIDADES y se edita libremente.
4. Export/Import (`assets.json`) para persistir los cambios.

Así obtenés la data canónica del juego de 1986 en un formato propio y editable,
sin depender de la caja negra del emulador para el producto final.


### Captura automática de salas de juego

El botón **▶ Ir al juego + capturar (auto)** avanza la intro del emulador
automáticamente (fire sostenido hasta detectar el game loop en 0x4064) y captura
la primera sala jugable con:
  - el mapa completo (name table → nuestro formato)
  - las entidades (derivadas de los sprites activos: jugador, enemigos, objetos)
  - metadata de estado del juego (room_x, room_y, room_num, lives) leída de la RAM

Todo queda como una sala editable en `ASSETS.rooms`, abrible en los editores.


### Captura del castillo completo

El botón **🏰 Capturar castillo completo** recorre todas las salas forzando las
room-coords del juego (0xE320/0xE321) y llamando al redibujo (sub_64DD), limpiando
la name table entre cada una. Captura cada sala única a nuestro formato y las agrega
de una. El assets.json ya viene con 10 salas del castillo pre-capturadas + título +
primera sala.

Extractor offline equivalente: `extractor/extract_castle.js` (Node).


### Las 100 habitaciones

El castillo de The Castle tiene 100 habitaciones más la intro y la sala inicial.
El direccionamiento es BCD: room_x (0xE320) usa el nibble alto como decena (0-9)
y el bajo como unidad (0-9); room_y (0xE321) recorre 0-9. Barriendo ese espacio
y forzando el redibujo (sub_64DD) se capturan las 100 salas únicas.

El assets.json ya incluye las 102 salas (intro + primera + 100 del castillo).
Para que entre embebido, los tiles se deduplican en un pool global: de 76.800
tiles (100x768) a solo ~628 únicos, y el motor los rehidrata al cargar
(core.js::rehydrateTiles). Total: ~39KB gzip.


### Clasificación de entidades

Las entidades no se adivinan por el sprite: se leen de la tabla de objetos del
juego en RAM (0xE416, 8 entradas de 5 bytes: flag, type, col, row, data). El byte
`type` lo mapea el juego a handlers distintos (sub_4901/48AD/4882/4872...), que
traducimos a tipos legibles:
  0x36 -> key (recogible estático), 0x37 -> collectible, 0x38/39/3A -> enemy
  (con movimiento/colisión), 0x3B -> door (salida).
El castillo completo trae 24 llaves, 33 puertas, 82 enemigos, 12 coleccionables.

### Audio (PSG AY-3-8910)

`emu/psg.js` sintetiza el sonido del PSG con Web Audio: 3 osciladores cuadrados
(tonos), ruido blanco, y traducción de los registros R0-R13 a frecuencia y volumen
(freq = 1.79MHz / (16*período)). Usa rampas lineales para ataque inmediato sin clicks.

IMPORTANTE sobre el sonido de The Castle: el juego es casi silencioso. No tiene
música de intro (durante el título solo escribe 3 registros al PSG, ningún tono).
Su audio son efectos puntuales disparados por eventos de gameplay (objeto tipo 0x23
-> sub_7510), difíciles de reproducir fuera del juego real. Por eso el panel incluye
un botón "🔊 Activar / probar sonido" que emite un beep de prueba para confirmar que
el motor de audio funciona. El audio se activa con el primer click (política de
autoplay del navegador).


## Editor de propiedades y comportamiento (por tipo)

El editor de ENTIDADES edita el comportamiento **por tipo**: ajustás un tipo
(enemy/key/door/collectible/object) y se aplica a TODOS los objetos de ese tipo
en todo el juego. Hay un toggle "Por tipo / Objeto" para alternar con la edición
individual (override por objeto).

Sistema de capas:
- **Por tipo** (principal): edita TYPE_DEFAULTS via Engine.setTypeBehavior; se
  guarda en ASSETS.typeBehaviors para export/import y se reaplica al cargar
  (applyTypeBehaviors). Un cambio afecta a todos los objetos del tipo.
- **Por objeto** (override): guarda en objeto.behavior y pisa el default solo
  para ese objeto.

Propiedades: Movimiento (estático/patrulla/vuela/rebota), Eje (h/v), Velocidad,
Rango (celdas), Al tocar (nada/mata/recoge+puntos/salida+llaves).

El motor (behaviorOf) resuelve default-del-tipo + override en runtime. Verificado:
poner rango=3 en el tipo enemy hace que los 4 enemigos de la sala patrullen 6
celdas cada uno simultáneamente.



## Colocar y mover objetos en el mapa

En el modo "Objeto" del editor de ENTIDADES hay una barra de herramientas:
- **✋ Mover**: click sobre un objeto lo selecciona; click en otra celda lo mueve ahí.
- **+ enemy / + key / + door / + collect. / + object**: click en el mapa coloca
  un objeto nuevo de ese tipo en la celda (col/row exactos).

Cada objeto guarda col/row (celda) y x/y (píxeles) coherentes.

### Nota sobre las salas "vacías"
39 de las 100 salas no tienen objetos — esto NO es un fallo de extracción. El
contador oficial del juego (0xE494, cantidad de objetos por sala) confirma
exactamente 61 salas con objetos (148 en total) y 39 sin objetos. Esas 39 son
salas de tránsito/arquitectura en el juego original. Con la herramienta de
colocación podés agregarles objetos si querés rediseñarlas.


## Jugable: navegación entre salas y objetivo

El botón "▶ Jugar el castillo" arranca una partida en modo grilla con:
- **Transiciones entre salas**: al caminar hasta un borde abierto (sin pared en
  el collision map), se carga la sala vecina del castillo. La conexión usa las
  coords BCD: salir por la derecha → room_x+1 (unidad), etc.
- **Objetivo**: recoger las 24 llaves repartidas por el castillo (HUD: KEY x/24).
  Las llaves recogidas no reaparecen al volver a una sala (estado global).
- **Vidas y enemigos**: los enemigos matan al tocarlos (comportamiento editable);
  4 vidas; las puertas marcadas como "salida" ganan si tenés las llaves.

El estado (llaves, score, vidas) persiste entre salas. engine.js: changeRoom,
findRoomByCoords, loadRoomIntoEngine, y game._collected para items globales.

Nota: las 100 salas capturadas tienen room_y=0 (varían por room_x), así que la
navegación principal es horizontal por la fila del castillo.


## Control preciso de posición de entidades

El panel de propiedades (modo Objeto) tiene una sección POSICIÓN con campos
editables de **Columna (0-29)** y **Fila (3-23)**, más la posición pixel resultante.
Dos formas de posicionar, sincronizadas:
- Click en el mapa con la herramienta Mover (rápido).
- Coordenadas exactas en el panel (preciso).
Ambas aplican el offset real (x=col*8+8, y=row*8+31), así la entidad queda donde
corresponde visualmente. Se persiste en col/row al exportar.
