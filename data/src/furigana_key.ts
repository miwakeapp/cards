/** Builds an exact key for the generated JMDict furigana lookup. */
export function furiganaKey(
  jmdictId: string,
  spelling: string,
  reading: string,
): string {
  return `${jmdictId}|${spelling}|${reading}`;
}
