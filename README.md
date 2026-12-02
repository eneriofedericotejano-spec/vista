# NETWATCH NOC — JavaScript Edition

JavaScript/Node.js implementation of an AI-assisted real-time network monitoring and diagnostic dashboard. It uses Express and stores its data in `data/netwatch.json` (no database server required).

## Requirements
- Windows 10/11, Linux, or macOS
- Node.js 18 or newer (npm included)
- `ping` available in the system PATH
- Network access from the host to the targets being monitored

## Run on Windows
1. Extract the ZIP to a writable folder.
2. Install Node.js 18+ if it is not installed.
3. Double-click `run.bat`. The script installs Express on first run and starts the web server.
4. Browse to `http://127.0.0.1:5000`.

## Run from a terminal
```bash
npm install
npm start
```
Then open `http://127.0.0.1:5000`.

## Features
- Device inventory: add, edit, delete, and check registered hosts.
- Periodic monitoring checks every 15 seconds (configurable in `server.js` settings/API).
- Diagnostic verification of configured gateway, DNS target, public target, and optional endpoint.
- Rule-based fault localization and troubleshooting recommendations.
- Incident timeline for status transitions and diagnostic checks.
- Outcome recording; successful recorded actions are suggested again for similar diagnostic findings.
- JSON persistence under `data/netwatch.json`.

## Important limitations
- “AI-assisted” currently means transparent rule-based diagnosis plus retrieval of recorded successful troubleshooting outcomes; it is not a trained ML model or an LLM.
- Ping/ICMP does not prove that a service is healthy. Some devices block ping, so validate using SNMP, TCP checks, device logs, and application tests as appropriate.
- Fault localization is a heuristic. It does not automatically discover switch port topology, VLANs, physical links, or firewall/ISP telemetry.
- Device status checks run from the Node.js host. The host must have network reachability to the targets.
- The server binds to `127.0.0.1` by default and is intended for local testing. Do not expose it to the internet. Before multi-user or production deployment, add authentication, authorization, CSRF protection, audit logging, input hardening, TLS, and managed storage/backups.
- Change the sample device entries and configured gateway/DNS/public target to match your own network. Settings can be updated through `PUT /api/settings`.

## API overview
- `GET /api/health`
- `GET/POST /api/devices`, `PUT/DELETE /api/devices/:id`
- `POST /api/monitor/run`, `GET /api/monitor/status`
- `POST /api/diagnostics/run` with optional `{ "endpoint": "192.168.0.25" }`
- `GET/POST /api/outcomes`
- `GET /api/incidents`, `GET /api/summary`
- `GET/PUT /api/settings`
