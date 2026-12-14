export const notesPort = () => {
  const value = process.env.NOTES_PORT ?? "4323";
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
    throw new Error("NOTES_PORT must be an integer between 1 and 65535.");
  }
  return port;
};
