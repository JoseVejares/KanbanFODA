# FODA · Tablero Kanban

Monorepo con frontend React + Tailwind CSS, Backend for Frontend (BFF) NestJS y API NestJS. El tablero funciona en memoria, sin base de datos.

## Iniciar en desarrollo

Requiere Node.js 22.22.3+ o 24.15.0+ y npm.

1. En Google Cloud Console crea un OAuth Client ID de tipo **Web application**.
2. Configura como URI de redirección autorizada: `http://localhost:3001/api/auth/google/callback`.
3. Configura la pantalla de consentimiento OAuth y agrega tu correo como usuario de prueba si la aplicación está en modo de pruebas.
4. Copia `apps/bff/.env.example` a `apps/bff/.env` y completa `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_ALLOWED_EMAIL` con tu cuenta.
5. Ejecuta:

```bash
npm install
npm run dev
```

Abre http://localhost:5173 e inicia sesión con Google. Solo se acepta la cuenta indicada en `GOOGLE_ALLOWED_EMAIL`.

## Seguridad de la sesión

- OAuth Authorization Code con PKCE S256, `state` y `nonce` aleatorios de un solo uso y con expiración.
- El ID token se valida en el servidor con las claves de Google y se comprueban emisor, audiencia, `azp`, expiración, emisión, `nonce` y correo verificado. Los tokens de Google no se guardan.
- La app crea una sesión opaca aleatoria de 256 bits. Solo se guarda su hash en memoria; no es un JWT aceptado por el cliente.
- La sesión caduca a los 60 segundos sin renovación. El BFF la rechaza después del vencimiento y el frontend ejecuta logout automáticamente.
- Cookie `HttpOnly`, `SameSite=Lax`, `Path=/` y `Secure` en producción (`__Host-foda_session`).
- Mutaciones requieren origen permitido y cabecera propia; límites de solicitudes en memoria, Helmet, validación de entrada y límite de 10 KB al cuerpo HTTP.
- El API y BFF escuchan solo en localhost por defecto. En producción, termina TLS en un proxy de confianza, usa un solo origen para frontend y BFF, y establece `BIND_HOST` y `TRUST_PROXY` solo con las direcciones reales del proxy.

Los registros de sesión y los límites de solicitudes viven en memoria: reiniciar el BFF cierra todas las sesiones. Para múltiples instancias hace falta un almacén compartido y un rate limiter distribuido. El proyecto todavía no incluye una base de datos para las tarjetas.

## Servicios

- Frontend React + Vite: http://localhost:5173
- BFF NestJS: http://localhost:3001/api
- API NestJS: http://localhost:3000

## Estructura

```text
apps/
  web/   React, TypeScript, Vite y Tailwind CSS
  bff/   NestJS, OAuth de Google, sesiones y proxy de API
  api/   NestJS, operaciones del tablero en memoria
```
