# Environment Setup (Windows & POSIX)

## Prerequisites

- **Node.js 22+** (LTS recommended)
- **Docker Desktop** (for local PostgreSQL 16)

## Setup Steps

1. Copy environment template:
   ```powershell
   Copy-Item .env.example .env
   ```
   Set a strong random `TOKEN_PEPPER`. Optionally set `GEMINI_API_KEY`.
2. Install dependencies:
   ```powershell
   npm install
   ```
3. Start PostgreSQL:
   ```powershell
   npm run db:up
   ```
4. Apply migrations and import the dataset (idempotent):
   ```powershell
   npm run db:import
   ```
5. Start the REST API + Genie web app (`http://localhost:4000`):
   ```powershell
   npm run dev:api
   ```
6. Start the MCP server (`http://localhost:4001/mcp`):
   ```powershell
   npm run dev:mcp
   ```

## Windows PowerShell Note

If PowerShell blocks `npm.ps1` due to execution policy, use `npm.cmd` (for example, `npm.cmd run test`).
