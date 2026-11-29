# ---- Build stage ----
FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies first (cached unless package files change)
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build the production bundle into /app/dist.
# Optional: docker build --build-arg VITE_WISPR_API_KEY=... (empty = mock mode).
# Note: a key baked in at build time is visible to anyone who loads the page.
COPY . .
ARG VITE_WISPR_API_KEY=""
ENV VITE_WISPR_API_KEY=$VITE_WISPR_API_KEY
RUN npm run build

# ---- Serve stage ----
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost/ >/dev/null || exit 1

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
