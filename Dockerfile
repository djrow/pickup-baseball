# Use the long-term-supported Node LTS Alpine image
FROM node:22-alpine AS builder

WORKDIR /app

# Install build dependencies for better-sqlite3 compilation
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Final lean runtime image
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# Copy node modules and code
COPY --from=builder /app /app

RUN mkdir -p /app/data && chown -R node:node /app
USER node

# Expose HTTP port
EXPOSE 3000

# Volume mount point for SQLite database persistence
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
