import { closeDatabase, initializeDatabase } from '../db/database.js';
import { regenerateCaddyfile } from '../lib/caddyfile.js';

initializeDatabase();
regenerateCaddyfile()
  .catch((error) => {
    console.error('Failed to generate Caddyfile', error);
    process.exitCode = 1;
  })
  .finally(closeDatabase);
