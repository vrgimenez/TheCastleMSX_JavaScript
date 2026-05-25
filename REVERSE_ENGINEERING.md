# The Castle — Ingeniería inversa de la lógica (desde el disasm)

> Hallazgos verificados sobre `the_castle_disasm.asm` (ORG 0x4000, 1820 subrutinas).
> Cada afirmación cita la dirección/subrutina exacta. Lo marcado ✅ está
> verificado contra el código; 🔶 es parcial/inferido; ❓ es pendiente.

---

## 1. Estado del jugador en RAM ✅

| Dir | Nombre | Significado |
|-----|--------|-------------|
| 0xE320 | player_x | posición X en pixels (sub-tile) |
| 0xE321 | player_y_t | Y en tiles |
| 0xE324 | lives | vidas |
| 0xE333 | room_number | sala actual |
| 0xE334 | player_col | columna del jugador (0-29) |
| 0xE335 | player_row | fila del jugador (0-19) |
| 0xE33D | score[3] | puntaje BCD (3 bytes) |
| 0xEAC9 | frame_ctr | contador de frames del juego |
| 0xEACA | player_speed | velocidad / contador sub-pixel |
| 0xEACB | anim_frame | frame de animación |
| 0xEACC | facing | dirección (0=der, 0xFF=izq) |
| 0xEAD6 | move_transition | contador 0x00..0x11 (17) de transición de paso |
| 0xEAE0 | game_over | flag |
| 0xEAE1 | room_exit | código de salida (1=arriba,3=der,5=abajo,7=izq) |

## 2. Movimiento del jugador — sub_40BB ✅

El movimiento NO es libre en pixels: es **basado en celdas con una transición
animada**. La variable clave es `move_transition` (0xEAD6):

- Va de `0x00` a `0x11` (17 pasos). Mientras transiciona, el jugador se desliza
  de una celda a la siguiente (animación de paso).
- En 0x40CB se lee el joystick (`sub_4515`).
- 0x40D4: si la transición llegó a 0x11 → se completa el paso (resetea a 0).
- 0x40E3-0x40FA: según `anim_frame` (0xEACB), calcula dirección vertical
  (D=0x01 baja / D=0xFF sube) — el jugador puede subir/bajar escaleras.
- 0x40FC-0x4121: según `facing` (0xEACC) calcula dirección horizontal (E).

**Implicancia para el motor moderno:** el original usa movimiento "grid + tween"
estilo Lode Runner, no física de plataformas con gravedad. Esto es importante:
The Castle es un juego de **trepar/caminar por celdas**, no de saltos físicos.

## 3. Colisión — sub_4A06 / sub_49C7 ✅ (hallazgo central)

```
sub_4A06:
  si B (col) > 0x1D  -> fuera de límites
  si C (row) > 0x13  -> fuera de límites
  A = tilemap[row*30 + col]      ; via sub_49C7 -> sub_49B6 (stride 30)
  A = A AND 0x0A                 ; testea bits 1 y 3
  si A != 0  -> SÓLIDO (bloqueado)
```

**Regla de colisión real: `tile & 0x0A`** (bits 1 y 3), NO `tile != 0` como
asumía el port en C. El tilemap vive en 0xE496 (stride 30, 30×30 celdas).

`sub_4A38` además chequea una capa extra en `0xE6EE` para ciertos tiles
(probablemente plataformas que dejan pasar desde abajo).

## 4. Sistema de mapeado de salas 🔶

Las salas se identifican por coordenadas BCD `g_room_x` (0xE320 unidades) y
`g_room_y` (0xE321), formando una **grilla tipo castillo**. No hay una tabla
lineal simple de "sala N = datos X"; el juego usa:

- **sub_518E**: itera la tabla en `0x5748` (entradas de 5 bytes:
  `[room_x, col, row, script_ptr_lo, script_ptr_hi]`, terminador 0xFF) para
  resolver **triggers de transición** entre salas. Solo casos especiales.
- Cada sala se **dibuja ejecutando un script** en ROM. Scripts conocidos:
  - 0x598D — pantalla "THE END" / victoria
  - 0x588D — sala de juego variante 1
  - 0x58D1 — sala de juego variante 2
  - 0x57DE — sala con flag especial (bit 3 de room_y)
- **sub_55F6** interpreta el script (1 byte/frame). Opcodes confirmados (de room.c):
  - 0x3D = SETPOS (col,row) — mueve cursor
  - 0x40 = END — fin de script
  - 0x20 = SPACE (tile 0), 0x21 = NOP
  - resto = índice de tile a dibujar

- **sub_5E86**: al cargar, traduce cada tile de sala vía tabla en ROM y escribe
  el resultado en `tilemap[off]` (0xE496) y una segunda capa en `tilemap[off+0x258]`.
  Esto es lo que construye el mapa de colisión lógico desde el script.

## 5. Sprites del jugador — ROM 0x5DD6 ✅

- 4 frames de caminata, cada uno = 3 capas de color (cyan 0x07, rojo 0x08,
  amarillo 0x0B) superpuestas. Cada capa = 1 sprite 16×16 = 32 bytes.
- Verificado byte-a-byte contra el dump de VRAM.
- La animación del sprite la maneja **sub_6F5C**, que selecciona frame según
  `frame_ctr & 0x03` y `facing`, y dibuja a la name table.

## 6. Sistema de objetos y enemigos ✅ (descifrado y verificado)

### Tabla de objetos — 0xE416
8 entradas de 5 bytes. Estructura de cada objeto (confirmada en sub_7096):
```
+0  flag    (0 = slot vacío; bit0 = activo)
+1  type    (0x36..0x3B, ver abajo)
+2  col     (columna en celdas, posición X)
+3  row     (fila en celdas, posición Y)
+4  flags   (dirección/estado de movimiento — bits 0-3)
```

### Tipos de objeto (despachados en sub_43CE y sub_719D)
- **0x36** → recogible estático (llave/tesoro). Manejo especial en sub_7279.
- **0x37** → collectible (sub_4901)
- **0x38 / 0x39 / 0x3A** → enemigo con movimiento (sub_48AD/4882/487A, con colisión)
- **0x3B** → objeto/puerta con render y movimiento (sub_4872)

### Movimiento de enemigos — sub_719D (✅ verificado en runtime)
`sub_7096` carga el objeto en registros: A=type, H=col, L=row, C=flags.
Los **bits del byte flags (offset +4)** controlan el movimiento:
- **bit 0** : objeto activo / en movimiento
- **bit 1** : sentido (0 = un lado, 1 = el otro)
- **bit 2** : eje vertical activo
- **bit 3** : modo/animación alterna

El movimiento se aplica con INC/DEC sobre H (col) y L (row):
- sub_7126: INC H (derecha)   · sub_7139: DEC H (izquierda)
- sub_7155: maneja L (vertical)
- sub_70B6/7103/6A7C: actualizan posición y dibujan el sprite
- sub_4566/4A06: colisión con el mapa → al chocar, **invierte el sentido**
  (cambia el bit de dirección en flags).

**Patrón confirmado con datos reales** (observando 0xE416 frame a frame):
un enemigo en row fijo patrulla horizontalmente — flags=0x01 lo mueve hacia un
lado (col 14→12→11→9), al llegar al límite **flags pasa a 0x03** e invierte
(col 9→11→...). Es patrullaje con rebote en paredes, manteniendo la fila (row).
El valor D (0x00/0x04/0x0C/0x16/0x1C/0x22) selecciona el frame de animación del
sprite según la dirección.

Esto es exactamente lo que el motor reimplementa en engine.js (modo enemigo:
patrulla horizontal, rebota en pared), ahora respaldado por la mecánica real.

## 7. Llaves y puertas 🔶

- Llaves: `check_key_pickup` (sub_438D). Recogerlas incrementa un contador y suma
  score (sub_5D87 hace la suma BCD).
- Puertas: `check_door_exit` (sub_4499). La salida de sala setea `room_exit`
  (0xEAE1) con el código de dirección, que luego `sub_5053` procesa.
- Coleccionables: tabla procesada por `update_collectibles` (sub_434A).

## 8. Música — sub_75D4 ✅

- ISR de VBlank que avanza el reproductor PSG (AY-3-8910).
- Datos de música: dos streams (canal A/B) con punteros; formato de notas con
  duración en bits bajos.

---

## Conclusión sobre el alcance de la RE

Lo **estructural y de datos** (sprites, tiles, scripts de sala, tablas, reglas de
colisión) es extraíble con certeza y está documentado arriba. La **lógica
dinámica frame-perfecta** (timing exacto de IA de enemigos, sistema procedural
completo de generación del castillo) requiere ejecutar/emular el código Z80 para
replicarse 1:1 — es un esfuerzo de orden de magnitud mayor.

El motor moderno (CASTLE FORGE) adopta lo verificado: regla de colisión `tile&0x0A`
disponible, sprites reales del jugador, y deja el resto como sistema configurable
desde el editor, que es lo pragmático para un proyecto mantenible.


## 9. Colisión real — dos reglas ✅ (corregido)

Hay DOS reglas de solidez sobre el tilemap lógico (0xE496, stride 30):
- **sub_49FD: `tile & 0x80`** — solidez PRINCIPAL (paredes del castillo). Es la
  que da el mapa de colisión correcto (~240-280 celdas sólidas por sala, coincide
  con las paredes visibles).
- **sub_4A06: `tile & 0x0A`** — chequeo secundario (tipos especiales de tile,
  ej. plataformas que se atraviesan desde abajo). La capa extra está en 0xE6EE.

Valores típicos del tilemap: 0xE0/0xA0 (paredes, bit7=1 -> sólido), 0x10/0x20
(decorativo, bit7=0 -> libre). El collision map de cada sala se captura aplicando
`tile & 0x80` y se guarda en room.collision[row][col] (24x30). El motor lo usa
tanto para el jugador (solidAt) como para el patrullaje de enemigos (solidCell),
dando colisión fiel: los enemigos patrullan amplio rebotando en paredes reales.


## 10. Navegación del castillo — grilla 10x10 en room_x BCD ✅

DESCUBRIMIENTO CLAVE (sub_5084, 0x5084-0x50CC): el castillo de 100 habitaciones
NO usa room_y para la grilla. Todo está codificado en room_x como BCD:
- nibble alto (decena) = FILA del castillo (0-9)
- nibble bajo (unidad) = COLUMNA del castillo (0-9)

La dirección de movimiento (A = 1/3/5/7) cambia room_x con aritmética BCD (DAA):
- A=1 (arriba):    room_x - 0x10  (fila - 1)
- A=5 (abajo):     room_x + 0x10  (fila + 1)
- A=3 (derecha):   room_x + 0x01  (columna + 1)
- A=7 (izquierda): room_x - 0x01  (columna - 1)

Esto mapea las 100 salas en una grilla 10x10 perfecta (verificado: 99 salas
presentes, falta solo 0x70 que es la posición del demo). El motor reimplementa
esto en changeRoom: decodifica room_x BCD a (fila,columna), aplica el delta, y
recompone para buscar la sala vecina. Navegación 2D fiel al original.

Objetivo (fiel): las llaves abren puertas. Tocar una puerta con una llave la abre
(consume la llave) y permite avanzar a la sala vecina; sin llaves, bloquea.


## 11. Offset de origen col/row -> pixel ✅ (medido)

La conversión de (col,row) de la tabla de objetos a posición pixel NO es col*8
directo. Midiendo el sprite del jugador en el emulador (col/row en RAM 0xE334/35
vs posición real en la sprite attribute table 0x1B00) se obtuvo un offset
constante y consistente:
    x = col * 8 + 8
    y = row * 8 + 31
El +31 en Y (~4 celdas) explica por qué antes los enemigos quedaban embebidos en
las paredes superiores: les faltaba ese desplazamiento hacia abajo. El motor
aplica ORIGIN_OFFSET = {x:8, y:31} al cargar y mover entidades.

## 12. Animación de entidades ✅

TYPE_SPRITES mapea cada tipo a frames del sprite_bank con fps de animación:
enemy [24,25,26,27] @0.15, player [0,1,2,3] @0.2, etc. spriteForEntity elige el
frame según e._anim (avanzado en updateEntities). Antes los enemigos sin spriteIdx
se dibujaban como cuadrados de color; ahora ciclan su sprite animado.
