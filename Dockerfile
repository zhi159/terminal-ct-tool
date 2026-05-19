# Terminal CT Server Docker Image
# Multi-stage build for minimal image size

FROM oven/bun:1-alpine AS builder

WORKDIR /app

# Copy server source
COPY dist/terminal-ct-server /app/terminal-ct-server

# Production stage
FROM oven/bun:1-alpine

WORKDIR /app

# Copy pre-built server binary from builder
COPY --from=builder /app/terminal-ct-server /app/terminal-ct-server

# Create runtime directory
RUN mkdir -p /root/.terminal-ct/server

EXPOSE 3000

# Run as non-root user for security
USER bun

CMD ["./terminal-ct-server"]
