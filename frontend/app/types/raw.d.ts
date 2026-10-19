// Vite's `?raw` suffix imports a file's contents as a string (used by the /docs page).
declare module "*?raw" {
  const content: string;
  export default content;
}
