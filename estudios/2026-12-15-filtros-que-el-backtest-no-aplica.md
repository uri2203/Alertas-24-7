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
