# The existing V1 worker supplies its verified tunnel client and cryptography runtime.
FROM dilms-tunnels:latest
COPY v2/mcp/tunnel_worker.py /app/tunnel_worker.py
