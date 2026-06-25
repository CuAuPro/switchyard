import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sourceDir = resolve(root, 'node_modules', 'monaco-editor', 'min', 'vs');
const targetDir = resolve(root, 'src', 'assets', 'monaco', 'vs');

if (!existsSync(sourceDir)) {
  console.error(`Monaco source assets not found at ${sourceDir}`);
  process.exit(1);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
cpSync(sourceDir, targetDir, { recursive: true });
