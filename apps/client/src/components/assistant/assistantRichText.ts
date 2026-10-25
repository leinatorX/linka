export interface RichTextSegment {
  type: "text" | "command" | "bookmark" | "category";
  text?: string;
  name?: string;
  id?: string;
}

export function parseRichTextSegments(text: string, commands: Array<{ name: string }> = []) {
  const segments: RichTextSegment[] = [];
  let rest = text;
  const regex = /(\/[\w\u4e00-\u9fa5-]+ )|(@\[.*?\]\(.*?\))|(\$\[.*?\]\(.*?\))/;
  while (true) {
    const match = rest.match(regex);
    if (!match) {
      if (rest) segments.push({ type: "text", text: rest });
      break;
    }
    if (match.index! > 0) {
      segments.push({ type: "text", text: rest.substring(0, match.index) });
    }
    if (match[1]) {
      if (isKnownSlashCommand(match[1], commands)) {
        segments.push({ type: "command", name: match[1] });
      } else {
        segments.push({ type: "text", text: match[1] });
      }
    } else if (match[2]) {
      const mentionMatch = match[2].match(/^@\[(.*?)\]\((.*?)\)/);
      if (mentionMatch) {
        segments.push({ type: "bookmark", name: mentionMatch[1], id: mentionMatch[2] });
      }
    } else if (match[3]) {
      const catMatch = match[3].match(/^\$\[(.*?)\]\((.*?)\)/);
      if (catMatch) {
        segments.push({ type: "category", name: catMatch[1], id: catMatch[2] });
      }
    }
    rest = rest.substring(match.index! + match[0].length);
  }
  return segments;
}

export function isKnownSlashCommand(value: string, commands: Array<{ name: string }>) {
  const normalizedValue = value.trim().toLowerCase();
  return commands.some((cmd) => cmd.name.trim().toLowerCase() === normalizedValue);
}
