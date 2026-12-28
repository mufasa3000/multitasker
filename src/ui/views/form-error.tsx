/** Sentence case for a domain message ("name is required" → "Name is required"). */
export function sentenceCase(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

/** The message of a rejected form submission, sentence-cased. */
export function FormError({ message }: { message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p class="error" role="alert">
      {sentenceCase(message)}
    </p>
  );
}
