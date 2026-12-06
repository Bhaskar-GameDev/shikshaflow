# ---- Build stage ----
FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies first (cached unless package files change)
COPY package.json package-lock.json ./
# Fail loudly if the install did not complete (npm can exit 0 after a network error).
RUN npm ci && test -x node_modules/.bin/tsc && test -x node_modules/.bin/vite

# Copy source and build the production bundle into /app/dist.
# No API keys are built in: a key in the JavaScript bundle is readable by anyone who opens the page
# (SF-13). This image serves the phone-only app; for shared accounts, sync and server-held AI keys,
# deploy the school server (docs/DEPLOYMENT.md).
COPY . .
RUN npm run build

# ---- Serve stage ----
FROM nginx:1.27-alpine
# nginx.conf is a template: at start-up the image's entrypoint writes it to
# /etc/nginx/conf.d/default.conf with ${NGINX_LOCAL_RESOLVERS} replaced by the container's own DNS
# servers. Only variables that exist in the environment are replaced, so nginx's own $uri etc. stay.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost/ >/dev/null || exit 1

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
