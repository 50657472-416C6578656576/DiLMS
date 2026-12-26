export function tableRows(prompt: string, options: readonly { text: string }[]) {
  if (!options.length) return prompt.split('\n').map((line) => line.split('|'));
  return options.map((row) => {
    try {
      const data: unknown = JSON.parse(row.text);
      if (
        Array.isArray(data) &&
        data.length >= 2 &&
        data.length <= 6 &&
        data.every((cell): cell is string => typeof cell === 'string')
      )
        return data;
    } catch {
      // Unrecognized legacy rows stay visible as plain text.
    }
    return [row.text];
  });
}
