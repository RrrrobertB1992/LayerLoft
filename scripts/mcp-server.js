#!/usr/bin/env node
/**
 * LayerLoft Native Model Context Protocol (MCP) Stdio Server
 * 
 * Usage in Claude Desktop / Cursor / Antigravity config:
 * {
 *   "mcpServers": {
 *     "layerloft": {
 *       "command": "node",
 *       "args": ["<path-to-layerloft>/scripts/mcp-server.js"]
 *     }
 *   }
 * }
 */

const readline = require('readline');
const path = require('path');

// Ensure database is initialized before serving requests
const { initDatabase } = require('../server/database');
const { handleMcpMessage, LOCAL_USER } = require('../server/mcp/handler');

async function main() {
  await initDatabase();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    try {
      const message = JSON.parse(trimmed);
      // This server runs on the LayerLoft computer and opens the database file itself,
      // so whoever can start it can already read everything: it works with full access,
      // like an admin. The HTTP endpoints need an API key instead (#103).
      const response = await handleMcpMessage(message, LOCAL_USER);
      process.stdout.write(JSON.stringify(response) + '\n');
    } catch (err) {
      const errResponse = {
        jsonrpc: '2.0',
        error: { code: -32700, message: `Parse error: ${err.message}` }
      };
      process.stdout.write(JSON.stringify(errResponse) + '\n');
    }
  });

  process.stderr.write('[LayerLoft MCP] Stdio server initialized and listening on stdin\n');
}

main().catch(err => {
  process.stderr.write(`[LayerLoft MCP] Fatal error: ${err.message}\n`);
  process.exit(1);
});

