// A four-digit radix matches the Korean 억 / 만 groupings exactly.
export function formatMesoNumber(value) {
  const rounded = Math.trunc(value);
  if (!Number.isFinite(rounded) || rounded === 0) return "0";

  const absolute = Math.abs(rounded);
  const eok = Math.floor(absolute / 100_000_000);
  const man = Math.floor((absolute % 100_000_000) / 10_000);
  const units = absolute % 10_000;
  const groups = [];
  if (eok) groups.push(eok + "억");
  if (man) groups.push(man + "만");
  if (units) groups.push(String(units));
  return (rounded < 0 ? "-" : "") + groups.join(" ");
}

export function formatMeso(value) {
  return formatMesoNumber(value) + " 메소";
}
