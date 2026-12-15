# El stop móvil, implementado de verdad

## Qué había

`trailingStop` existía **solo dentro del backtester**. Cero apariciones en
`tracker.js`, `sim-trading.js` y `scanner.js`. Y había además una
`calcTrailingStop` en `risk.js` que no usaba nadie. O sea: dos implementaciones,
ninguna conectada al producto, y el backtest cobrando las ganancias de un gesto
que nadie hacía.

**Me corrijo en un punto de lo que dije antes:** el trailing del backtester no
era "instantáneo e irreal". El bucle itera sobre velas del propio marco de
entrada, así que ya movía el stop una vez cada 4 h, que es un ritmo realista. El
defecto no era el ritmo: era que **el sistema real no lo tenía en absoluto**.

## Qué hay ahora

Una sola función, `nivelTrailing` en `risk.js`, con reglas pesimistas:

- No se activa hasta ganar un **1%**.
- Se coloca a **1,5 × ATR** del precio.
- **Nunca retrocede.**
- Se mueve **como mucho una vez por vela del marco de entrada** (4h → cada 4h),
  que es el ritmo al que una persona puede reaccionar de verdad.
- El stop nuevo **rige desde la vela siguiente**, nunca dentro de la que lo
  generó: nadie mueve una orden a mitad de vela.

La usan los tres: `recorrerCamino` (y por tanto el tracker y la cuenta de
papel), y el backtester.

## Y lo que lo hace existir: los avisos

Un stop móvil que no se avisa no existe, porque tú operas a mano. Así que:

- La alerta original ya dice que el stop móvil está activo y que llegarán
  avisos.
- Cada ciclo, si el nivel mejora al menos un **0,3%** respecto a lo ya avisado,
  llega un mensaje **MOVER STOP** con el nivel nuevo, el viejo y cuánto deja
  asegurado.
- El mensaje termina diciendo lo único que importa: *si no lo mueves, la
  operación sigue con el stop viejo y este aviso no cuenta.*

## Lo que mide ahora

Con el sistema tal y como es (horizonte 24 h), 29 operaciones:

| Cierre | Ops | Aporta |
|---|---:|---:|
| TIMEOUT | 18 | +20,08% |
| SL | 8 | −24,98% |
| TRAILING | 3 | +4,08% |
| **TOTAL** | **29** | **−0,81%** |

Fuera de muestra sigue en **−3,79%**; dentro pasa de +2,64% a **+2,98%**.
El trailing aporta poco porque **casi no le da tiempo a actuar**.

## El hallazgo gordo: el horizonte contradice a los objetivos

Con 24 h **ninguna operación llega al objetivo**. Ni una. Abriendo el horizonte
a 200 h para medir cuánto tardan de verdad:

- **Mediana: 40 horas.**
- Se resuelven solas dentro de 24 h: **9 de 28**.
- Entre 24 y 48 h: 7. Más de 48 h: 12.

O sea: el sistema calcula objetivos que normalmente tardan **~40 horas** en
tocarse, y cierra todo a las **24**. Está cortando la mayoría de las
operaciones a mitad de vuelo.

Esa es la diferencia entera entre −0,81% y el +30,76% que daba con 48 h: dos
operaciones que llegan a objetivo (+28,44%) y cuatro cierres de trailing más.

**No he cambiado el horizonte**, porque ponerlo en 48 h *porque mide mejor*
sería ajustar al ruido con 29 operaciones. Lo que sí es un argumento legítimo es
el estructural: una mediana de 40 h dice que 24 h es demasiado corto para los
objetivos que el propio sistema calcula, independientemente de lo que gane.

Las dos salidas coherentes:

1. **Alargar el horizonte** (tracker, cuenta de papel y texto de la alerta) para
   que cuadre con los objetivos. Más tiempo expuesto por operación.
2. **Acercar los objetivos** (`calcDynamicTP`) para que quepan en 24 h. Menos
   recorrido por operación.

Lo que no es coherente es lo de ahora: pedir un objetivo a 40 h y cerrar a las
24.
