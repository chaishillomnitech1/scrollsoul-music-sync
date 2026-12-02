# Multi-stage build for optimized production image
FROM node:20-alpine AS builder

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install ALL dependencies. The build step below runs `npm run build` (tsc),
# and typescript lives in devDependencies — a production-only install here
# leaves the build without its compiler and kills the image build in
# under a minute (run 46654656465, commit 63de3a7, step "Build and push
# Docker image", 43s). Dev dependencies are pruned again after the build.
RUN npm ci && \
    npm cache clean --force

# Copy source code
COPY . .

# Build TypeScript
RUN npm run build

# Drop devDependencies so the production stage copies a production-only tree
RUN npm prune --omit=dev

# Production stage
FROM node:20-alpine

# Add metadata
LABEL maintainer="ScrollSoul Sovereign Empire"
LABEL description="ScrollSoul Music Sync - Unified Publishing System"
LABEL version="1.3.0"

# Create app user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Set working directory
WORKDIR /app

# Copy dependencies from builder
COPY --from=builder --chown=nodejs:nodejs /app/node_modules ./node_modules

# Copy built application
COPY --from=builder --chown=nodejs:nodejs /app/dist ./dist
COPY --from=builder --chown=nodejs:nodejs /app/package*.json ./

# Use non-root user
USER nodejs

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start application
CMD ["node", "dist/index.js"]
