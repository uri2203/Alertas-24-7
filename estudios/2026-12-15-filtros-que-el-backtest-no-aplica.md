# El backtest mide un sistema que no es el que opera

## El hallazgo

Cuatro filtros corren en producción y **ninguno** se aplica en el backtest:

| Filtro | En el escáner | En el backtester |
|---|---|---|
| `checkSpread` | sí | **no** |
| `checkTimeFilter` | sí | **no** |
| `checkInvalidation` | sí | **no** |
| enfriamiento (cooldown) | sí | **no** |

Es el mismo problema que ya arreglamos con el motor de decisión, un piso más
abajo: la decisión ya es común, pero las **puertas que la rodean** no.

## Cuánto se llevan por delante

Medido sobre 7 pares, 1000 velas de 1h, umbral 60
(`estudios/medir-filtros-produccion.js`):

```
Señales operables (lo que cuenta el backtest): 28
  mueren en el filtro de spread ...  0  (0,0%)
  mueren por la hora (2-5am MX) ...  6  (21,4%)
  LLEGAN A ENVIARSE ............... 22  (78,6%)
```

**Una de cada cinco operaciones que el backtest contó, producción no las manda.**

El filtro de spread no mata ninguna: dispara en el 2,9% de las velas en general,
pero esas velas casi nunca coinciden con una señal operable (lógico, una vela
violenta suele dar confluencia baja).

## El filtro horario no selecciona mejor

```
ENVIADAS    21 ops, media -2,482%
BLOQUEADAS   6 ops, media -0,596%
```

Las que bloquea eran **mejores** que la media de las que deja pasar. Con 6
operaciones no se puede concluir nada firme, pero desde luego no hay indicio de
que ese filtro ayude. Y cuesta el 21,4% de la muestra, que es mucho cuando
llegar a 30 operaciones lleva meses.

## Y el `checkSpread` no mide un spread

```js
const priceChange  = |close - closePrevio| / closePrevio * 100;   // es un RETORNO
const candleSpread = (high - low) / close * 100;                  // es el RANGO
const spread = Math.min(priceChange, candleSpread);               // el menor
```

Ninguna de las dos cosas es la horquilla de compra-venta. Son dos medidas de
volatilidad, y se queda con la menor, así que solo salta cuando **las dos**
pasan del 3%. Llamarlo "spread" hace pensar que el deslizamiento está cubierto,
y no lo está: lo único que cubre costos es el 0,2% de ida y vuelta.

## Lo que esto NO dice

Al medir esto apareció que las señales recientes pierden (−52,13% netos en 21
operaciones). **Ese número no se puede comparar con el +48% del backtest**, y
no lo desmiente:

- Horizonte de 50 velas de 1h = **2 días**; el backtest deja correr la operación
  hasta el stop o el objetivo.
- Salida simple por stop/objetivo; el backtest usa stop dinámico y objetivos
  parciales.
- Ventana de ~41 días (1000 velas de 1h) contra los 200 días del backtest: casi
  no se solapan.

Son dos preguntas distintas. La única forma de salir de este laberinto de
mediciones retrospectivas que se contradicen es la **validación hacia delante**:
el papel, con el sistema completo, filtros incluidos.

## Qué hacer

1. **Decidir y medir el filtro horario.** O se aplica también en el backtest, o
   se quita de producción. Hoy están desalineados y el número que usamos para
   calibrar el umbral está inflado en un 21,4% de muestra.
2. **Renombrar `checkSpread`.** Es un filtro de volatilidad. Que se llame así.
3. **Aplicar el enfriamiento y la invalidación en el backtest**, o declarar en
   el informe que el backtest es un techo optimista.

---

# ACTUALIZACIÓN: alineado, y el resultado NO aguanta

Se aplicaron las cinco puertas en el backtester, en el mismo orden que el
escáner: hora → spread → decisión → invalidación → anti-contradicción →
enfriamiento. `checkTimeFilter` ahora acepta la hora de la vela
(`checkTimeFilter(tsSegundos)`); sin eso el backtest usaba la hora de cuando lo
ejecutabas.

## Antes y después (7 pares, 1200 velas de 4h, umbral 60, costos incluidos)

| | Sin filtros | **Alineado** |
|---|---:|---:|
| Operaciones (dentro + fuera) | 52 | **29** |
| Dentro de muestra | +6,51% (22 ops) | **+0,11% (13 ops)** |
| FUERA de muestra | +48,12% (30 ops) | **+30,66% (16 ops)** |

## La prueba de concentración, que es la que importa

| | Sin filtros | **Alineado** |
|---|---:|---:|
| Total fuera de muestra | +48,12% | +30,66% |
| Sin el mejor par | +28,22% | **+7,99%** |
| Sin los dos mejores | +13,74% | **−2,01%** |
| Pares en positivo | 5 de 7 | **4 de 7** |

**ADAUSDT aporta el 74% del total con 3 operaciones.**

## Qué significa

El resultado que reporté el 14 de diciembre **no sobrevive** a medir el sistema
que de verdad opera. Quitando dos pares se vuelve negativo, y tres cuartas
partes de la ganancia salen de un par con tres operaciones. Eso no es una
ventaja: es un par que tuvo un buen mes.

Las reservas que puse entonces —30 operaciones son pocas, fuera rinde 5 veces
más que dentro— apuntaban en esta dirección. Ahora la prueba de robustez falla
directamente.

El umbral 60 se calibró con el backtest SIN filtros. Habría que recalibrarlo
contra el sistema alineado, pero con 13 operaciones dentro de muestra no hay
material para calibrar nada: cualquier umbral que se elija con esa muestra
estará ajustado al ruido.

**Conclusión operativa: no hay ventaja demostrada.** Lo único que puede
resolverlo es la validación hacia delante en papel, con el sistema completo,
dejándola correr los meses que haga falta.

---

# ACTUALIZACIÓN 2: medido lo que el sistema HACE, el resultado es negativo

Siguiendo el barrido aparecieron dos regalos más que el backtest se hacía a sí
mismo, y los dos estaban en la salida de la operación:

## 1. Un stop móvil que el sistema no ejecuta

`trailingStop` existe **solo en el backtester**. Cero apariciones en
`tracker.js`, en `sim-trading.js` y en `scanner.js`. La alerta que recibes lleva
stop, objetivo 1 y objetivo 2 — y ninguna instrucción de ir moviendo el stop.

Medido: cerraba **7 de 29 operaciones (24%)** y aportaba **+9,15%** de un
+30,76% total.

## 2. El doble de tiempo

| | Horizonte |
|---|---|
| Backtester | **48 h** |
| `tracker.js` (`HORIZONTE_MS`) | 24 h |
| Cuenta de papel | 24 h |

El backtest le daba a cada operación el doble de tiempo para salir bien. El
cierre por tiempo resolvía 12 de 29 operaciones (41%).

## El viaje del número

Fuera de muestra, 7 pares, umbral 60, costos incluidos:

| Qué se mide | Ops | Neto |
|---|---:|---:|
| 1. Sin filtros, con trailing, 48 h | 30 | **+48,12%** |
| 2. Con los filtros de producción | 16 | **+30,66%** |
| 3. Sin trailing y con horizonte 24 h | 16 | **−3,79%** |

**La fila 3 es lo que el sistema hace.** Dentro de muestra queda en +2,64% (13
ops, 53,8% aciertos) y fuera en **−3,79%** (16 ops, 43,8% aciertos).

El `+48%` no era una ventaja: era la suma de tres cosas que el sistema no hace
— ignorar sus propios filtros, mover un stop que nadie mueve y aguantar la
operación el doble de tiempo.

## Qué queda en pie

- **No hay ventaja demostrada. La medida honesta es negativa.**
- Con 16 operaciones fuera de muestra tampoco se demuestra lo contrario: no es
  "el sistema pierde", es "no hay nada que sostenga que gana".
- Recalibrar el umbral contra esta medición sería ajustar al ruido: 13
  operaciones dentro de muestra no dan para elegir nada.
- El trailing se puede volver a activar con `TRAILING=1` y el horizonte con
  `HORIZONTE_HORAS`, pero entonces lo que se mide no es el producto. Si el
  trailing parece buena idea, el camino es **implementarlo en el sistema real**
  (tracker, papel y el texto de la alerta) y volver a medir, no dejarlo
  encendido solo en el backtest.
