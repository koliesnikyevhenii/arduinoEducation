# Dashboard image: Vite build served by nginx, which also proxies /api and /hub to the
# API container. Same origin for page, API and SignalR -> the browser never does CORS,
# so the API's dev-only CORS policy (http://localhost:5173) stays exactly as it is.

FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . ./
# Empty VITE_API_URL = relative URLs (/api/..., /hub/telemetry) -> same origin via nginx.
# (`??` in the code keeps "", so the localhost:54344 dev fallback does not kick in.)
ARG VITE_CAM_URL=http://192.168.0.12
ARG VITE_PAD_INVERT=true
RUN printf 'VITE_API_URL=\nVITE_CAM_URL=%s\nVITE_PAD_INVERT=%s\n' \
        "$VITE_CAM_URL" "$VITE_PAD_INVERT" > .env.production.local \
 && npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
