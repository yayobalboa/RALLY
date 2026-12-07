// Rellena estos tres valores después de completar la guía de instalación.
// Son identificadores públicos, no contraseñas ni claves privadas.
export const CONFIG = {
  sheetId: "1TZV4LlIz9Af2qLJF8yMn1enzcFZGFF6PHeJBxTgCRtI",
  googleClientId: "230415861831-fsd7ol9hm1gdh3asveab7sgb8unq3ibi.apps.googleusercontent.com",
  scriptUrl: "https://script.google.com/macros/s/AKfycbxbpfKN1HIAajBlTx6ycS-QIwsqf3uoLhVYoP1TGZzi7_CXcDeChQoDyX6imOmOwgj1/exec",
  refreshSeconds: 30,
};

export const isConfigured = () =>
  !CONFIG.sheetId.startsWith("PEGA_") &&
  !CONFIG.googleClientId.startsWith("PEGA_") &&
  !CONFIG.scriptUrl.includes("PEGA_");
