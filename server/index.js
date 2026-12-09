/**
 * Start the Stone Clash server:   npm run play   (builds the game first)
 *                           or:   npm run server (API only, for `npm run dev`)
 *
 * It prints the addresses to open. Anyone on the same Wi-Fi uses the
 * "Wi-Fi" one. (The first time, Windows may ask whether Node.js may use the
 * network: allow it on private networks, or the other device can't connect.)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, lanAddresses } from './app.js';

const PORT = Number(process.env.PORT) || 8787;
const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = process.argv.includes('--api-only') ? null : path.join(here, '..', 'dist');

const { server } = createApp({ staticDir });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`Port ${PORT} is busy - is the server already running?`);
  else console.error(err);
  process.exit(1);
});

// No host given = listen on every network card, IPv4 and IPv6, so other devices can reach it.
server.listen(PORT, () => {
  console.log(`Stone Clash server running on port ${PORT}${staticDir ? '' : ' (API only)'}`);
  console.log(`  This computer:  http://localhost:${PORT}`);
  for (const address of lanAddresses()) console.log(`  Wi-Fi:          http://${address}:${PORT}`);
});

