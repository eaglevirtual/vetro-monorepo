import { decodeHTML } from "entities";
import { keccak256, toBytes } from "viem";

const termsUrl = "https://vetro.org/terms-of-use";
const endMarker = "— END OF TERMS OF USE —";

function extractTerms(html: string) {
  const headingMatch = Array.from(
    html.matchAll(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi),
  ).find(
    (match) =>
      decodeHTML(match[0].replace(/<[^>]*>/g, "")).trim() === "Terms of Use",
  );
  if (!headingMatch || headingMatch.index === undefined) {
    throw new Error('Could not find the "Terms of Use" heading');
  }

  const remainder = html.slice(headingMatch.index);
  let visibleText = "";
  let endOffset = -1;
  for (const match of remainder.matchAll(/<[^>]*>|[^<]+/g)) {
    if (match[0].startsWith("<")) {
      continue;
    }
    visibleText += decodeHTML(match[0]);
    if (visibleText.includes(endMarker)) {
      endOffset = (match.index ?? 0) + match[0].length;
      break;
    }
  }
  if (endOffset === -1) {
    throw new Error(`Could not find the "${endMarker}" end marker`);
  }

  const lines = remainder
    .slice(0, endOffset)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .replace(/<(\/?)(p|h[1-6]|li|br)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .split(/\r?\n/)
    .map((line) => decodeHTML(line).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const text = lines.join("\n");
  const endIndex = text.indexOf(endMarker);
  if (endIndex === -1) {
    throw new Error(`Could not find the "${endMarker}" end marker in text`);
  }
  return `${text.slice(0, endIndex + endMarker.length)}\n`;
}

async function main() {
  const response = await fetch(termsUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch Terms page: ${response.status}`);
  }

  const termsText = extractTerms(await response.text());
  console.log(keccak256(toBytes(termsText)));
}

await main();
