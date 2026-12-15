/** Mapy: odkazy na navigaci k adrese. */

/**
 * Odkaz na navigaci k místu. Mapy Google: `dir/?api=1` otevře rovnou navigaci k zadané adrese
 * v telefonu i na počítači a nepotřebuje souřadnice ani klíč k API.
 */
export const navigateLink = (location: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(location.trim())}`;
