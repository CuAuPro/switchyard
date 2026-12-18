export function parseVariables(text: string) {
  return Object.fromEntries(
    text.split(/\r?\n/).flatMap((line) => {
      if (!line.trim()) return [];
      const match = /^([a-zA-Z_][a-zA-Z0-9_]*)=(.*)$/.exec(line);
      if (!match)
        throw new Error('Use KEY=value for each environment variable.');
      return [[match[1], match[2]]];
    }),
  );
}
