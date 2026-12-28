export type IdGenerator = () => string;

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const ID_LENGTH = 12;

export const randomId: IdGenerator = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH));
  let id = "";
  for (const byte of bytes) {
    // 32 symbols divide 256 evenly, so masking introduces no bias.
    id += ALPHABET.charAt(byte & 31);
  }
  return id;
};
