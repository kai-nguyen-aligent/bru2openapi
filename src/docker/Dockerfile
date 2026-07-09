FROM python:3.13-slim

# Install Node.js and build dependencies needed by mitmproxy
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm curl && rm -rf /var/lib/apt/lists/*

# Install Python tools
RUN pip install --no-cache-dir --break-system-packages mitmproxy mitmproxy2swagger

# Install Bruno CLI
RUN npm i -g @usebruno/cli

WORKDIR /app

# Install local dependencies
RUN npm init -y && npm i fast-xml-parser path-expression-matcher

COPY dist/ /app/dist/
COPY src/docker/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

ENTRYPOINT ["/app/entrypoint.sh"]
