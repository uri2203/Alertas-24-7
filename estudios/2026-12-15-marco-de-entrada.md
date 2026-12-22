# El marco de entrada: producción usa el diario, todo lo medido era de 4h

## El hecho

En el escáner, `candlesByTF` se construye recorriendo `config.tfs` en orden
`['1h','4h','1d']`, así que el orden de inserción es ese. Y después:

```js
const entryTF = Object.keys(candlesByTF).pop();   // -> '1d'
```

**En producción el marco de entrada es el DIARIO.**

En el backtester, en cambio, `velasPorTF` se construye metiendo primero el marco
padre y luego el marco probado, así que `.pop()` devuelve el marco probado. Y
todas las mediciones de estos días se han hecho con `tf = '4h'`.

> Todo lo que he medido —los filtros, el stop móvil, el horizonte, el +30,66%,
> el −3,79%, la concentración de ADA— describe un sistema de 4h.
> **Producción emite señales con marco de entrada diario.**

El marco de entrada no es un detalle: de él salen la estructura y los niveles, el
ATR (y por tanto las distancias de stop y objetivo), la escala del filtro de
spread, la volatilidad del score dinámico y el ritmo del stop móvil.

## Cómo salió

Corriendo un ciclo real del escáner para comprobar que registra, el filtro de
spread bloqueó **5 de los 7 pares** (3,1% a 5,8%), cuando midiendo el histórico
solo saltaba en el 2,9% de las velas. Esa discrepancia era la punta del hilo: en
vivo el filtro mira **velas diarias**, donde un recorrido del 3-5% es lo normal
en una altcoin, y en el backtest mira velas de 4h.

## Lo que NO se puede concluir todavía

Medí el backtest con `TF=1d` y dio **cero operaciones en 3,3 años**, en los 7
pares. **Eso es una limitación de mi arnés, no un resultado del producto:**
`TF_PARENT['1d']` es `null`, así que con marco diario el backtester se queda sin
marco superior, `velasPorTF` tiene un solo marco y la decisión no puede
tomarse nunca. En vivo sí hay tres marcos (1h, 4h y 1d), así que esa
configuración no está medida — ni a favor ni en contra.

## Las dos salidas coherentes

1. **Que producción entre en 4h**, que es lo que está medido. El cambio es
   pequeño (elegir el marco de entrada a propósito en vez de con `.pop()`), pero
   cambia qué señales salen, así que es una decisión de producto.
2. **Que el backtester sepa medir la configuración real** (tres marcos con el
   diario de entrada), lo que exige darle un marco padre al diario —el semanal—
   o permitir que el marco de entrada no sea el mayor.

Lo que no se sostiene es lo de ahora: ajustar, medir y pre-registrar sobre un
sistema de 4h mientras el que corre entra en diario.

## Efecto sobre el pre-registro

El pre-registro de `validacion-hacia-delante.md` congela los parámetros y estima
**una señal cada 7 días** a partir del histórico. Esa estimación sale del
sistema de 4h. **Para la configuración que de verdad corre, el ritmo de señales
es desconocido**, y el ciclo de prueba sugiere que puede ser mucho más bajo: si
el filtro de spread descarta 5 de 7 pares en cada ciclo, las señales serán
bastante más raras que una por semana.

Hasta que se decida 1 o 2, el calendario de la validación no se puede estimar.

---

# RESUELTO: producción entra en 4h

Se eligió la opción 1. Y el arreglo no es "cambiar el orden de `config.tfs`" —eso
sería volver a depender del orden de inserción, que es justo el fallo. El marco
de entrada **se pide, no se adivina**:

```js
export const MARCO_ENTRADA = process.env.MARCO_ENTRADA || '4h';
const entryTF = candlesByTF[MARCO_ENTRADA] ? MARCO_ENTRADA : Object.keys(candlesByTF).pop();
```

Y `decidirSenal` acepta ahora `marcoEntrada`, porque **tocar solo el escáner no
habría servido de nada**: la decisión elegía su propio marco igual, con
`marcos[marcos.length - 1]`. Si no se le pide, mantiene el comportamiento viejo,
así que no rompe a quien llame sin el parámetro. El backtester también lo pide
explícito (`marcoEntrada: tf`).

## Comprobado en un ciclo real

| | Antes (entrada 1d) | Ahora (entrada 4h) |
|---|---|---|
| Bloqueos por spread | **5 de 7 pares** (3,1%–5,8%) | **ninguno** |
| Pares que llegan a estructura | 2 | **7** |
| WinRate que imprime | 60% (inventado) | 0% (real) |

El filtro de spread ya no descarta casi todo, porque mide recorridos de 4h y no
de un día entero.

Y los números del backtest **no se han movido** (+0,11% dentro, +30,66% fuera),
que es lo que debía pasar: ahí `.pop()` ya devolvía el marco probado, así que el
cambio es puro refactor.

## Lo que queda cojo, medido

Producción pasa **tres** marcos (1h, 4h, 1d) y el backtest **dos** (4h, 1d), los
dos entrando ya en 4h. Medido sobre 490 puntos:

- Misma decisión: **99,0%** (485 de 490).
- Distinta: **1,0%** (5), y **siempre en la misma dirección**: con tres marcos el
  sistema emite menos. Cero casos en que tres emita y dos no.

O sea que el backtest es un **poco optimista en número de señales**: hay señales
que él toma y producción se saltaría. Son todas SHORT en los ejemplos. Es un
residuo pequeño y conocido, no una divergencia de fondo — pero conviene
recordarlo al leer cualquier conteo de operaciones.
