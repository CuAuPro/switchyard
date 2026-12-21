export function parseVariables(text: string) {
  const entries: [string, string][] = [];
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const lineNumber = index + 1;
    const invalid = () =>
      new Error(`Invalid .env syntax on line ${lineNumber}. Use KEY=value.`);
    const match =
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
    if (!match) throw invalid();

    const [, key, raw] = match;
    const quote = raw[0];
    if (quote !== '"' && quote !== "'" && quote !== '`') {
      entries.push([key, raw.split('#', 1)[0].trim()]);
      continue;
    }

    const pattern =
      quote === '"'
        ? /^"((?:\\"|[^"])*)"\s*(?:#.*)?$/
        : quote === "'"
          ? /^'((?:\\'|[^'])*)'\s*(?:#.*)?$/
          : /^`((?:\\`|[^`])*)`\s*(?:#.*)?$/;
    let remaining = raw;
    let quoted = pattern.exec(remaining);
    while (!quoted) {
      if (++index >= lines.length) {
        throw new Error(
          `Invalid or unclosed quoted value in .env on line ${lineNumber}.`,
        );
      }
      remaining += '\n' + lines[index];
      quoted = pattern.exec(remaining);
    }
    let value = quoted[1];
    // Like dotenv, only double quotes expand newline/carriage-return escapes.
    if (quote === '"')
      value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    entries.push([key, value]);
  }

  // Keep dollar signs literal; do not expand variables or execute shell syntax.
  return Object.fromEntries(entries);
}

export async function readVariablesFile(file: Pick<File, 'size' | 'text'>) {
  if (file.size > 64 * 1024)
    throw new Error('Select an .env file under 64 KB.');
  const text = await file.text();
  parseVariables(text);
  return text;
}
