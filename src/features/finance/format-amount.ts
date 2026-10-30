export function formatAmount(amount: number) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "NGN",
    currencyDisplay: "narrowSymbol",
  }).format(amount);
}
