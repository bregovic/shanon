/** Zůstatek ze seznamu zápisů hlavní knihy (MD − Dal); seznam sčítá obraty po stranách, ne částku se znaménkem. */
export function glBalance(list: { totals?: Record<string, string> }): string {
  const t = list.totals!;
  return (Number(t.debit) - Number(t.credit)).toFixed(2);
}
