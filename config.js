// Rellena estos tres valores después de completar la guía de instalación.
// Son identificadores públicos, no contraseñas ni claves privadas.
export const CONFIG = {
  sheetId: "1TZV4LlIz9Af2qLJF8yMn1enzcFZGFF6PHeJBxTgCRtI",
  googleClientId: "230415861831-fsd7ol9hm1gdh3asveab7sgb8unq3ibi.apps.googleusercontent.com",
  scriptUrl: "https://script.googleusercontent.com/macros/echo?user_content_key=AYwcFupCf0VHs4ALYu4A2KEmHpq-hz45R0uaRp0uZhO8AFPlvggXsdZ3Jfd444L77sgjqq_2VHPkg1fJjZFwWyxolahNGsqEVBJWCDNoYvPTPJQVTHsknS9AmFRTOigh7ybGb5A3y0WcNufORnjTkDUjWHHk18rNhb1fVxKyXtlVr0z4MCmV2i84MpQiKQn-kPt4TG0HRup-cVYVBkWUWallYwiTFJnf-q89ulk_wbGlm52v5NZfUe1_xxStymPjO21asDOIeszCCDNT2mIWBofbfSYbqbAGyg&lib=MNPC7QonQQSwQiDXkkbQMW7Is2nCFLnrS",
  refreshSeconds: 30,
};

export const isConfigured = () =>
  !CONFIG.sheetId.startsWith("PEGA_") &&
  !CONFIG.googleClientId.startsWith("PEGA_") &&
  !CONFIG.scriptUrl.includes("PEGA_");