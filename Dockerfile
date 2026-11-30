# ---- Build stage ----
FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies first (cached unless package files change)
COPY package.json package-lock.json ./
# Fail loudly if the install did not complete (npm can exit 0 after a network error).
RUN npm ci && test -x node_modules/.bin/tsc && test -x node_modules/.bin/vite

# Copy source and build the production bundle into /app/dist.
# All keys are optional and default to empty: the app builds and starts without any.
# Note: a key baked in at build time is visible to anyone who loads the page.
COPY . .
ARG VITE_SARVAM_API_KEY=""
ARG VITE_GEMINI_API_KEY=""
ARG VITE_GROQ_API_KEY=""
ARG VITE_WISPR_API_KEY=""
ENV VITE_SARVAM_API_KEY=$VITE_SARVAM_API_KEY \
    VITE_GEMINI_API_KEY=$VITE_GEMINI_API_KEY \
    VITE_GROQ_API_KEY=$VITE_GROQ_API_KEY \
    VITE_WISPR_API_KEY=$VITE_WISPR_API_KEY
RUN npm run build

# ---- Serve stage ----
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost/ >/dev/null || exit 1

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
